// Sincronización cifrada de extremo a extremo sobre un repositorio privado de GitHub.
// GitHub solo ve datos cifrados: la clave sale de la contraseña y no se envía nunca.
import { merge } from './core.js';

const te = new TextEncoder(), td = new TextDecoder();
export const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
export const unb64 = s => Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0));

export async function deriveKey(pass, salt) {
  const k = await crypto.subtle.importKey('raw', te.encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
// La ruta va autenticada: nadie puede intercambiar dos ficheros sin que se note.
export async function seal(key, path, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(path) }, key, bytes));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return b64(out);
}
export async function open(key, path, text) {
  const u = unb64(text);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: te.encode(path) }, key, u.subarray(12)));
}
async function blobSha(text) {
  const b = te.encode(text), h = te.encode(`blob ${b.length}\0`), u = new Uint8Array(h.length + b.length);
  u.set(h); u.set(b, h.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', u))].map(x => x.toString(16).padStart(2, '0')).join('');
}

export class SyncError extends Error { constructor(m, status) { super(m); this.status = status; } }

function api(cfg) {
  return async (path, opt = {}) => {
    const r = await fetch(`https://api.github.com/repos/${cfg.repo}${path}`, {
      method: opt.method || 'GET', cache: 'no-store', body: opt.body && JSON.stringify(opt.body),
      headers: { Authorization: 'Bearer ' + cfg.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    if (opt.ok?.includes(r.status)) return null;
    if (!r.ok) throw new SyncError({ 401: 'GitHub no acepta el token. Puede haber caducado.', 403: 'GitHub ha rechazado la petición: revisa los permisos del token.', 404: 'No encuentro ese repositorio, o el token no tiene acceso a él.' }[r.status] || `GitHub ha respondido con el error ${r.status}.`, r.status);
    return r.status === 204 ? null : r.json();
  };
}

// Primera conexión: comprueba que el repo es privado y crea o valida la clave.
export async function connect({ repo, token, pass }) {
  const gh = api({ repo, token }), info = await gh('');
  if (!info.private) throw new SyncError('Ese repositorio es público. Usa uno privado para tus notas.');
  let meta = await gh('/contents/k.json', { ok: [404] });
  if (!meta) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), key = await deriveKey(pass, salt);
    const body = JSON.stringify({ v: 1, salt: b64(salt), check: await seal(key, 'k.json', te.encode('mynotes')) });
    await gh('/contents/k.json', { method: 'PUT', body: { message: 'init', content: btoa(body) } });
    return { repo, token, key, branch: info.default_branch };
  }
  const k = JSON.parse(td.decode(unb64(meta.content))), key = await deriveKey(pass, unb64(k.salt));
  try { await open(key, 'k.json', k.check); } catch { throw new SyncError('La contraseña no es la que usaste en el otro dispositivo.'); }
  return { repo, token, key, branch: info.default_branch };
}

const clean = o => Object.fromEntries(Object.entries(o).filter(([k]) => k[0] !== '_'));

// store: { all(), get(id), put(rec), putCopy(rec), getFile(id), putFile(id,{type,bytes}), hasFile(id) }
export async function syncOnce(cfg, store, tries = 3) {
  const gh = api(cfg);
  const head = (await gh('/git/ref/heads/' + cfg.branch)).object.sha;
  const base = (await gh('/git/commits/' + head)).tree.sha;
  const tree = await gh(`/git/trees/${base}?recursive=1`);
  if (tree.truncated) throw new SyncError('El repositorio es demasiado grande para sincronizarlo.');
  const remote = new Map(tree.tree.filter(e => e.type === 'blob').map(e => [e.path, e.sha]));
  const fetchBlob = async p => open(cfg.key, p, td.decode(unb64((await gh('/git/blobs/' + remote.get(p))).content)));
  const pool = async (list, fn) => { const q = [...list]; await Promise.all(Array.from({ length: 6 }, async () => { while (q.length) await fn(q.shift()); })); };

  // Bajar
  const sha = new Map(store.all().map(r => ['i/' + r.id, r._sha]));
  let changed = 0;
  await pool([...remote.keys()].filter(p => p.startsWith('i/') && remote.get(p) !== sha.get(p)), async p => {
    const rec = JSON.parse(td.decode(await fetchBlob(p)));
    if ('i/' + rec.id !== p) return;
    const m = merge(store.get(rec.id), rec);
    if (m.copy) await store.putCopy(clean(m.copy));
    await store.put({ ...clean(m.keep), _sha: remote.get(p), _dirty: m.dirty });
    changed++;
  });
  const live = new Set(store.all().filter(r => r.t === 'item' && !r.dead).flatMap(r => (r.files || []).map(f => f.id)));
  await pool([...live].filter(id => remote.has('f/' + id)), async id => {
    if (await store.hasFile(id)) return;
    const u = await fetchBlob('f/' + id), n = u.indexOf(0);
    await store.putFile(id, { type: td.decode(u.subarray(0, n)), bytes: u.slice(n + 1) }); changed++;
  });

  // Subir, todo en un único commit
  const up = [], entries = [];
  const add = (path, content) => entries.push({ path, mode: '100644', type: 'blob', content });
  for (const id of live) if (!remote.has('f/' + id)) {
    const f = await store.getFile(id); if (!f) continue;
    const t = te.encode(f.type + '\0'), u = new Uint8Array(t.length + f.bytes.length); u.set(t); u.set(f.bytes, t.length);
    add('f/' + id, await seal(cfg.key, 'f/' + id, u));
  }
  for (const r of store.all().filter(r => r._dirty)) {
    const c = await seal(cfg.key, 'i/' + r.id, te.encode(JSON.stringify(clean(r))));
    add('i/' + r.id, c); up.push([r.id, r.updated, await blobSha(c)]);
  }
  for (const p of remote.keys()) if (p.startsWith('f/') && !live.has(p.slice(2)) && store.isDeadFile(p.slice(2))) entries.push({ path: p, mode: '100644', type: 'blob', sha: null });
  if (entries.length) {
    let t = base, batch = [], size = 0;
    const flush = async () => { if (batch.length) t = (await gh('/git/trees', { method: 'POST', body: { base_tree: t, tree: batch } })).sha; batch = []; size = 0; };
    for (const e of entries) { batch.push(e); size += e.content?.length || 0; if (size > 4e6) await flush(); }
    await flush();
    const c = await gh('/git/commits', { method: 'POST', body: { message: 'sync', tree: t, parents: [head] } });
    try { await gh('/git/refs/heads/' + cfg.branch, { method: 'PATCH', body: { sha: c.sha } }); }
    catch (e) { if (e.status === 422 && tries > 1) return changed + await syncOnce(cfg, store, tries - 1); throw e; } // el otro dispositivo se adelantó
    for (const [id, updated, s] of up) { const r = store.get(id); await store.put({ ...r, _sha: s, _dirty: r.updated !== updated }); }
  }
  return changed;
}
