// Dos dispositivos contra un GitHub simulado en memoria.
import test from 'node:test'; import a from 'node:assert/strict'; import { createHash, randomUUID } from 'node:crypto';
import { connect, syncOnce } from '../public/sync.js';
function github() {
  const blobs = new Map(), trees = new Map(), commits = new Map(); let head = null, raced = null;
  const blob = t => { const b = Buffer.from(t), s = createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex'); blobs.set(s, t); return s; };
  const J = (o, status = 200) => new Response(JSON.stringify(o), { status });
  const commit = tree => { const s = randomUUID(); commits.set(s, tree); return s; };
  globalThis.fetch = async (url, o) => {
    const p = url.split('/repos/u/r')[1], body = o.body && JSON.parse(o.body); let m;
    if (p === '') return J({ private: true, default_branch: 'main' });
    if (p === '/contents/k.json') { const t = head && trees.get(commits.get(head)); if (o.method === 'PUT') { const tr = randomUUID(); trees.set(tr, { 'k.json': blob(Buffer.from(body.content, 'base64').toString()) }); head = commit(tr); return J({}, 201); } return t ? J({ content: Buffer.from(blobs.get(t['k.json'])).toString('base64') }) : J({}, 404); }
    if (p.startsWith('/git/ref/')) return J({ object: { sha: head } });
    if ((m = p.match(/^\/git\/commits\/(.+)/))) return J({ tree: { sha: commits.get(m[1]) } });
    if ((m = p.match(/^\/git\/trees\/(.+)\?/))) return J({ tree: Object.entries(trees.get(m[1])).map(([path, sha]) => ({ path, sha, type: 'blob' })) });
    if ((m = p.match(/^\/git\/blobs\/(.+)/))) return J({ content: Buffer.from(blobs.get(m[1])).toString('base64') });
    if (p === '/git/trees') { const t = { ...trees.get(body.base_tree) }; for (const e of body.tree) if (e.sha === null) delete t[e.path]; else t[e.path] = blob(e.content); const s = randomUUID(); trees.set(s, t); return J({ sha: s }, 201); }
    if (p === '/git/commits') return J({ sha: Object.assign(commit(body.tree)) , parent: (gh.parent = body.parents[0]) }, 201);
    if (o.method === 'PATCH') { if (raced) { const f = raced; raced = null; await f(); } if (gh.parent !== head && !gh.ignore) { return J({}, 422); } head = body.sha; return J({}); }
    throw Error(p);
  };
  const gh = { blobs, race: f => raced = f, files: () => Object.keys(trees.get(commits.get(head))) }; return gh;
}
const dev = () => { const m = new Map(), f = new Map(); return { m, f, all: () => [...m.values()], get: i => m.get(i), put: async r => void m.set(r.id, r), putCopy: async r => { const id = randomUUID(); m.set(id, { ...r, id, files: [], _dirty: true, updated: 99 }); }, hasFile: async i => f.has(i), getFile: async i => f.get(i), putFile: async (i, x) => void f.set(i, x), isDeadFile: id => [...m.values()].some(r => r.dead && r.files?.some(x => x.id === id)) }; };
const item = (id, text, updated = 1, x = {}) => ({ id, t: 'item', text, updated, _dirty: true, ...x });
test('ida y vuelta, cifrado, conflicto, carrera, borrado y contraseña errónea', async () => {
  const gh = github(), A = dev(), B = dev();
  const ca = await connect({ repo: 'u/r', token: 't', pass: 'contraseña larga' }), cb = await connect({ repo: 'u/r', token: 't', pass: 'contraseña larga' });
  await a.rejects(connect({ repo: 'u/r', token: 't', pass: 'otra' }), /contraseña/);
  A.m.set('1', item('1', 'secreto ñ', 1, { files: [{ id: 'x', type: 'image/jpeg' }] })); A.f.set('x', { type: 'image/jpeg', bytes: new Uint8Array([0, 1, 2, 0, 255]) });
  await syncOnce(ca, A); a.equal(A.m.get('1')._dirty, false);
  a.ok(![...gh.blobs.values()].some(v => /secreto|image/.test(v)));
  await syncOnce(cb, B); a.equal(B.m.get('1').text, 'secreto ñ'); a.deepEqual([...B.f.get('x').bytes], [0, 1, 2, 0, 255]);
  a.equal(await syncOnce(ca, A), 0, 'no vuelve a bajar lo que acaba de subir');
  A.m.set('1', { ...A.m.get('1'), text: 'de A', updated: 5, _dirty: true }); B.m.set('1', { ...B.m.get('1'), text: 'de B', updated: 4, _dirty: true });
  await syncOnce(ca, A); await syncOnce(cb, B); await syncOnce(ca, A);
  for (const D of [A, B]) a.deepEqual([...D.m.values()].map(r => r.text).sort(), ['de A', 'de B']);
  // B sube justo mientras A está subiendo
  A.m.set('2', item('2', 'dos')); B.m.set('3', item('3', 'tres'));
  gh.race(() => syncOnce(cb, B)); await syncOnce(ca, A).catch(e => { throw e; }); await syncOnce(cb, B);
  await syncOnce(ca, A); for (const D of [A, B]) a.equal(D.m.size, 4);
  A.m.set('1', { ...A.m.get('1'), text: '', dead: true, updated: 9, _dirty: true }); await syncOnce(ca, A); await syncOnce(cb, B);
  a.ok(B.m.get('1').dead); a.ok(!gh.files().includes('f/x'));
});
