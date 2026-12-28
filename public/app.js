import { norm, iso, parseIso, parseWhen, classify, nextDue, langOf, googleUrl, ics } from './core.js';
import { plain, summary } from './rich.js';
import { mount } from './blocks.js';
import { buildPrompt, fromAi, viaGroq, viaClaude, checkKey, AiError, AI_MSG } from './ai.js';
import { transcribe, checkGemini, VoiceError, VOICE_MSG } from './transcribe.js';
import { connect, syncOnce, b64, unb64 } from './sync.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uid = () => crypto.randomUUID();
const PREVIEW = !!window.claude || /claude/.test(location.hostname);
const P = {
  menu: 'M4 7h16M4 12h16M4 17h16', find: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12M15.5 15.5 20 20', mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21',
  stop: 'M7 7h10v10H7z', wave: 'M4 10v4M8 6v12M12 9v6M16 4v16M20 10v4', pic: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9h.01', nota: 'M6 4h12v16H6zM9 9h6M9 13h6',
  idea: 'M9 17h6M10 20.5h4M12 3a6 6 0 0 0-3.5 10.9c.4.3.5.7.5 1.1h6c0-.4.1-.8.5-1.1A6 6 0 0 0 12 3', check: 'm5 12 5 5 9-10', tarea: 'M4.5 4.5h15v15h-15zM8.5 12l2.5 2.5 4.5-5', all: 'M5 5h14M5 10h14M5 15h14M5 20h8', inbox: 'M4 13l3-8h10l3 8v6H4zM4 13h5l1 2.5h4L15 13h5',
  dir: 'M3.5 6h6l2 2.5h9V19h-17z', bin: 'M5 7h14M10 4h4M7 7l1 13h8l1-13', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5', plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6 6 18', pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7', say: 'M4 10v4h3l5 4V6L7 10zM15.5 9.5a4 4 0 0 1 0 5M18 7a8 8 0 0 1 0 10', wand: 'M5 19 15 9M13 5v3M19 11h-3M17.5 6.5l-1.5 1.5M8 6h.01M18 16h.01', undo: 'M9 7 5 11l4 4M5 11h9a5 5 0 0 1 0 10h-2', h: 'M7 5v14M17 5v14M7 12h10', ul: 'M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01', ol: 'M10 7h10M10 12h10M10 17h10M4 6l1.5-1v5M4 14h2.5L4 18h2.5', table: 'M4 5h16v14H4zM4 10h16M12 5v14', edit: 'M5 19l1-4L16 5l3 3L9 18z',
};
const svg = k => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${P[k]}"/></svg>`;

// ---------- Almacén: IndexedDB con copia en memoria ----------
const mem = new Map(), kv = {}, tempFiles = new Map();
let idb = null;
const rq = r => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
const st = (s, m = 'readonly') => idb.transaction(s, m).objectStore(s);
async function openDb() {
  try {
    const r = indexedDB.open('mynotes', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('recs', { keyPath: 'id' }); r.result.createObjectStore('files'); r.result.createObjectStore('kv'); };
    idb = await rq(r);
    idb.onversionchange = () => idb.close();
    for (const x of await rq(st('recs').getAll())) mem.set(x.id, x);
    const ks = await rq(st('kv').getAllKeys()), vs = await rq(st('kv').getAll()); ks.forEach((k, i) => kv[k] = vs[i]);
  } catch (e) { idb = null; console.warn('Sin IndexedDB', e); }
}
const chan = 'BroadcastChannel' in window ? new BroadcastChannel('mynotes') : null;
async function write(rec) {
  mem.set(rec.id, rec);
  if (idb) try { await rq(st('recs', 'readwrite').put(rec)); } catch { toast('No se ha podido guardar: el dispositivo no tiene espacio.'); }
  chan?.postMessage(rec);
}
// Todo cambio hecho por la persona pasa por aquí: marca la hora y lo deja pendiente de sincronizar.
function save(rec, patch) { const r = { ...(mem.get(rec.id) || rec), ...patch, updated: Date.now(), _dirty: true }; soonSync(); return write(r).then(() => r); }
const setKv = (k, v) => { kv[k] = v; if (idb) return rq(st('kv', 'readwrite').put(v, k)).catch(() => {}); };
async function putFile(id, blob) { if (idb) await rq(st('files', 'readwrite').put(blob, id)); else tempFiles.set(id, blob); }
const getFile = async id => idb ? rq(st('files').get(id)) : tempFiles.get(id);
const dropFile = id => { urls.delete(id); return idb ? rq(st('files', 'readwrite').delete(id)) : tempFiles.delete(id); };
const urls = new Map();
async function fileUrl(id) { if (!urls.has(id)) { const b = await getFile(id); if (!b) return ''; urls.set(id, URL.createObjectURL(b)); } return urls.get(id); }

const recs = () => [...mem.values()].filter(r => !r.dead);
const folders = () => recs().filter(r => r.t === 'folder').sort((a, b) => a.name.localeCompare(b.name));
const items = () => recs().filter(r => r.t === 'item' && !r.trash);
const byId = id => mem.get(id);
const folderName = id => { const f = byId(id); return f && !f.dead ? f.name : ''; };
async function ensureFolder(name) {
  name = name.trim().slice(0, 60); if (!name) return null;
  const f = folders().find(f => norm(f.name) === norm(name));
  return f ? f.id : (await save({ id: uid(), t: 'folder', name })).id;
}

// ---------- Vista ----------
let view = 'todas', shown = 100, playing = null;
const VIEWS = { todas: ['Todas', 'all'], bandeja: ['Sin carpeta', 'inbox'], tareas: ['Tareas', 'tarea'], ideas: ['Ideas', 'idea'] };
const today = () => iso(new Date());
const isLate = it => it.due && !it.done && (it.due < today() || (it.due === today() && it.time && it.time < new Date().toTimeString().slice(0, 5)));
function dayLabel(d) {
  const n = Math.round((parseIso(d) - parseIso(today())) / 864e5);
  if (n === 0) return 'Hoy'; if (n === 1) return 'Mañana'; if (n === -1) return 'Ayer';
  const x = parseIso(d), o = { weekday: 'short', day: 'numeric', month: 'short' };
  if (x.getFullYear() !== new Date().getFullYear()) o.year = 'numeric';
  const s = x.toLocaleDateString('es', o); return s[0].toUpperCase() + s.slice(1);
}
const REP = { d: 'cada día', w: 'cada semana', m: 'cada mes' };
const whenLabel = it => it.due ? dayLabel(it.due) + (it.time ? ', ' + it.time : '') + (it.rep ? ', ' + REP[it.rep] : '') : '';
const linksIn = t => [...new Set((t.match(/https?:\/\/[^\s<>"'|]+/g) || []).map(u => u.replace(/[.,;:!?)\]]+$/, '')))];

function sugText(s) {
  const k = { nota: 'Nota', idea: 'Idea', tarea: 'Tarea' }[s.kind], w = whenLabel(s);
  return `${k}${w ? ', ' + w[0].toLowerCase() + w.slice(1) : ''}` + (s.folderName ? ` en ${s.folder && folderName(s.folder) ? '' : 'la carpeta nueva '}<b>${esc(s.folderName)}</b>` : '');
}
function row(it) {
  const icon = it.kind === 'tarea' ? `<button class="ic" data-do="done" aria-label="${it.done ? 'Marcar pendiente' : 'Marcar hecha'}"><span class="box">${svg('check')}</span></button>` : `<span class="ic">${svg(it.kind)}</span>`;
  const m = [];
  if (it.trash) m.push('En la papelera');
  if (it.pin) m.push('Fijada');
  const S = summary(it.text), busy = running.has(it.id);
  if (S.total) m.push(`${S.done} de ${S.total}`);
  if (it.due) m.push(`<span class="${isLate(it) ? 'late' : ''}">${esc(whenLabel(it))}</span>`);
  if (it.folder && folderName(it.folder)) m.push(esc(folderName(it.folder)));
  if (!it.due) m.push(new Date(it.created).toLocaleDateString('es', { day: 'numeric', month: 'short' }));
  const img = (it.files || []).find(f => f.type.startsWith('image/')), aud = (it.files || []).find(f => f.type.startsWith('audio/')), l = linksIn(it.text);
  return `<article data-id="${esc(it.id)}" class="${it.done ? 'done' : ''}">${icon}
  <button class="open" data-do="open">${S.head ? `<strong>${esc(S.head)}</strong>` : ''}<p>${esc(S.rest) || (S.head ? '' : aud ? 'Nota de voz' : 'Foto')}</p><span class="meta">${m.map(x => x.startsWith('<') ? x : `<span>${x}</span>`).join('')}</span></button>
  ${img ? `<img data-file="${esc(img.id)}" data-do="open" alt="">` : '<span></span>'}
  ${aud ? `<audio controls preload="none" data-file="${esc(aud.id)}"></audio>` : ''}
  ${l.length ? `<div class="links">${l.slice(0, 3).map(u => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u.replace(/^https?:\/\/(www\.)?/, ''))}</a>`).join('')}</div>` : ''}
  ${busy ? '<div class="sug"><span class="busy">Organizando con IA…</span></div>' : it._ai && !it.trash ? `<div class="sug"><span>${esc(AI_MSG[it._ai] || AI_MSG.fail)}</span><button class="yes" data-do="ai">Reintentar</button><button data-do="noai">Dejar así</button></div>` : ''}
  ${it.sug && !it.trash && !busy ? `<div class="sug"><span>${sugText(it.sug)}</span><button class="yes" data-do="yes">Aceptar</button><button data-do="open">Cambiar</button><button data-do="no">No</button></div>` : ''}</article>`;
}
function current() {
  const q = norm($('q').value).split(/\s+/).filter(Boolean);
  let l = view === 'papelera' ? recs().filter(r => r.t === 'item' && r.trash) : items();
  if (q.length) return l.filter(i => { const h = norm([i.text, folderName(i.folder), i.kind, i.due && whenLabel(i)].join(' ')); return q.every(w => h.includes(w)); });
  if (view === 'bandeja') l = l.filter(i => !i.folder || !folderName(i.folder));
  if (view === 'tareas') l = l.filter(i => i.kind === 'tarea');
  if (view === 'ideas') l = l.filter(i => i.kind === 'idea');
  if (view.startsWith('f:')) l = l.filter(i => i.folder === view.slice(2));
  return l;
}
const EMPTY = { tareas: ['Nada pendiente', 'Escribe «llamar al dentista mañana a las 5» y la fecha se pone sola.'], ideas: ['Aún no hay ideas', 'Empieza una nota con «idea» y aparecerá aquí.'], papelera: ['La papelera está vacía', 'Lo que borres se queda aquí 30 días.'], bandeja: ['Todo tiene carpeta', 'Las notas sin clasificar aparecen aquí.'] };
function render() {
  if (view.startsWith('f:') && !folderName(view.slice(2))) view = 'todas';
  const its = items(), n = f => its.filter(f).length || '';
  const b = (v, ic, name, c) => `<button data-v="${esc(v)}" ${view === v ? 'aria-current="page"' : ''}>${svg(ic)}<span>${esc(name)}</span><small>${c}</small></button>`;
  $('side').innerHTML = '<b>MyNotes</b>' + b('todas', 'all', 'Todas', n(() => 1)) + b('tareas', 'tarea', 'Tareas', n(i => i.kind === 'tarea' && !i.done)) + b('ideas', 'idea', 'Ideas', n(i => i.kind === 'idea')) + b('bandeja', 'inbox', 'Sin carpeta', n(i => !i.folder || !folderName(i.folder))) + '<hr>'
    + folders().map(f => `<div class="row">${b('f:' + f.id, 'dir', f.name, n(i => i.folder === f.id))}<button class="ic" data-ren="${esc(f.id)}" aria-label="Editar carpeta ${esc(f.name)}">${svg('edit')}</button></div>`).join('')
    + `<button data-new>${svg('plus')}<span>Nueva carpeta</span></button><div class="end">${b('papelera', 'bin', 'Papelera', '')}<button data-set>${svg('gear')}<span>Ajustes</span><small>${kv.sync ? syncState : ''}</small></button></div>`;
  const searching = $('q').value.trim();
  $('title').textContent = searching ? 'Resultados' : view === 'papelera' ? 'Papelera' : VIEWS[view]?.[0] || folderName(view.slice(2));
  let l = current(), h = '';
  if (!l.length) {
    const [a, c] = searching ? ['Sin resultados', 'Prueba con otra palabra. La búsqueda ignora acentos y mayúsculas.'] : EMPTY[view] || ['Apunta lo primero que tengas en la cabeza', 'Escríbelo abajo o pulsa Dictar. Con «Clasificar» activado, te propongo si es nota, idea o tarea, su fecha y su carpeta.'];
    h = `<div class="empty"><strong>${a}</strong><p>${c}</p></div>`;
  } else if (view === 'tareas' && !searching) {
    const t = today(), wk = new Date(); wk.setDate(wk.getDate() + 7); const w = iso(wk);
    const G = [['Atrasadas', i => i.due && i.due < t], ['Hoy', i => i.due === t], ['Próximos 7 días', i => i.due > t && i.due <= w], ['Más adelante', i => i.due > w], ['Sin fecha', i => !i.due]];
    const open = l.filter(i => !i.done).sort((a, b) => ((a.due || '') + (a.time || '99')).localeCompare((b.due || '') + (b.time || '99')) || b.created - a.created);
    for (const [name, f] of G) { const g = open.filter(f); if (g.length) h += `<h2 class="${name === 'Atrasadas' ? 'late' : ''}">${name}</h2>` + g.map(row).join(''); }
    const d = l.filter(i => i.done).sort((a, b) => b.done - a.done).slice(0, 30); if (d.length) h += '<h2>Hechas</h2>' + d.map(row).join('');
  } else {
    l.sort((a, b) => !!b.pin - !!a.pin || !!a.done - !!b.done || b.created - a.created);
    h = l.slice(0, shown).map(row).join('') + (l.length > shown ? '<p><button class="btn" data-more>Mostrar más</button></p>' : '');
  }
  if (view === 'papelera' && l.length) h = '<p><button class="btn red" data-empty>Vaciar papelera</button></p>' + h;
  if (document.activeElement?.tagName !== 'AUDIO' && !playing) { $('list').innerHTML = h; hydrate($('list')); } else pendingRender = true;
}
let pendingRender = false;
function hydrate(root) { root.querySelectorAll('[data-file]').forEach(async e => { const u = await fileUrl(e.dataset.file); if (u) e.src = u; else e.alt = 'Aún sin descargar'; }); }
document.addEventListener('play', e => { if (e.target.closest?.('#list')) playing = e.target; }, true);
for (const ev of ['pause', 'ended']) document.addEventListener(ev, () => { playing = null; if (pendingRender) { pendingRender = false; document.activeElement?.blur?.(); render(); } }, true);

let tt; const T = $('toast');
function toast(msg, act, fn) {
  const t = T; t.textContent = msg; ([...document.querySelectorAll('dialog[open]')].at(-1) || document.body).append(t); // dentro del panel abierto, o quedaría debajo
  if (act) { const b = document.createElement('button'); b.textContent = act; b.onclick = () => { t.className = ''; fn(); }; t.append(b); }
  t.className = 'on'; const y = (set.open ? null : ed.open ? $('tools') : CAP)?.getBoundingClientRect().top; t.style.bottom = (y ? innerHeight - y + 10 : 70) + 'px'; clearTimeout(tt); tt = setTimeout(() => t.className = '', act ? 7000 : 4500);
}

// ---------- Clasificación, siempre en el dispositivo ----------
const nano = { state: 'unavailable', session: null };
const nanoOpt = { expectedInputs: [{ type: 'text', languages: ['es', 'en'] }], expectedOutputs: [{ type: 'text', languages: ['es'] }] };
async function checkNano() { try { nano.state = await LanguageModel.availability(nanoOpt); } catch { nano.state = 'unavailable'; } }
async function suggest(text, id, fixed) {
  text = plain(text); const fs = folders(), s = classify(text, fs, items().filter(i => i.id !== id && !i.sug).map(i => ({ ...i, text: plain(i.text) })));
  if (kv.nano && nano.state === 'available') try {
    nano.session ||= await LanguageModel.create(nanoOpt);
    const ses = await nano.session.clone();
    const schema = { type: 'object', required: ['tipo', 'carpeta'], properties: { tipo: { enum: ['nota', 'idea', 'tarea'] }, carpeta: { type: 'string' } } };
    const ask = ses.prompt(`Clasifica esta nota personal. Tarea = algo que hay que hacer. Idea = ocurrencia. Nota = información.\nCarpetas existentes: ${JSON.stringify(fs.map(f => f.name))}. Usa una existente si encaja; si no, propone un nombre corto de una o dos palabras en español.\nNota: ${JSON.stringify(text.slice(0, 2000))}`, { responseConstraint: schema, signal: AbortSignal.timeout(15000) });
    const r = JSON.parse(await ask); ses.destroy();
    const f = fs.find(f => norm(f.name) === norm(r.carpeta));
    s.kind = r.tipo; s.folder = f?.id || null; s.folderName = f?.name || r.carpeta.trim().slice(0, 40) || null;
    Object.assign(s, r.tipo === 'tarea' ? parseWhen(text) : { due: null, time: null, rep: null });
  } catch (e) { console.warn('IA local', e); }
  if (fixed) { s.folder = fixed; s.folderName = folderName(fixed); }
  return s;
}
async function applySug(it, s = it.sug) {
  if (!s) return it;
  const folder = (s.folder && folderName(s.folder) ? s.folder : s.folderName ? await ensureFolder(s.folderName) : null) || it.folder || null;
  return save(it, { kind: s.kind, folder, due: s.due, time: s.time, rep: s.rep, sug: null });
}

// ---------- Transformación con IA ----------
const running = new Set();
const aiReady = () => PREVIEW || !!kv.groq;
async function transform(id, instruction, fixed) {
  const it = byId(id); if (!it || running.has(id) || !it.text.trim()) return false;
  if (!aiReady()) { settings('ia'); return false; }
  const sent = it.text; running.add(id); capUi(); if (it._ai) await write({ ...it, _ai: null }); if (!ed.open) render();
  let code = null;
  try {
    if (!PREVIEW && !navigator.onLine) throw new AiError('offline');
    const p = buildPrompt({ text: sent, instruction, folders: folders().map(f => f.name), today: today() });
    const r = fromAi(PREVIEW ? await viaClaude(p) : await viaGroq(kv.groq, p)), now = byId(id);
    if (!now || now.dead || now.trash || now.text !== sent) { toast('La nota ha cambiado mientras la IA trabajaba. La dejo como la tienes.'); return false; }
    const patch = { text: r.text, raw: now.raw ?? sent, _ai: null };
    if (kv.ai && !now.folder) {
      const f = folders().find(f => norm(f.name) === norm(r.folder)), w = now.due ? { due: now.due, time: now.time, rep: now.rep } : r.kind === 'tarea' ? parseWhen(instruction ? plain(r.text) : sent) : { due: null, time: null, rep: null };
      const s = { kind: r.kind, folder: f?.id || null, folderName: f?.name || r.folder || null, ...w };
      if (fixed) { s.folder = fixed; s.folderName = folderName(fixed); }
      if (s.folderName || s.kind !== now.kind || s.due !== (now.due || null)) patch.sug = s;
    }
    let done = await save(now, patch); if (kv.direct && done.sug) done = await applySug(done);
    toast(instruction ? 'Cambio hecho' : 'Nota organizada', 'Deshacer', async () => { const n = byId(id); if (n.text === r.text) { await save(n, { text: sent, sug: null }); refreshEd(id); render(); } });
    refreshEd(id); return true;
  } catch (e) {
    code = e.code || 'fail'; if (!e.code) console.warn(e);
    const now = byId(id); if (now && !instruction) await write({ ...now, _ai: code });
    if (instruction || ed.open) toast(code === 'offline' && instruction ? 'Sin conexión no puedo usar la IA.' : AI_MSG[code]);
    return false;
  } finally { running.delete(id); capUi(); if (!ed.open) render(); }
}
// Lo que se dictó sin conexión se organiza al recuperarla.
async function resumeAi() { if (PREVIEW || !kv.groq || !navigator.onLine) return; for (const i of items().filter(i => i._ai === 'offline')) await transform(i.id); }

// ---------- Captura ----------
// La misma franja amarilla crea notas y añade a las ya creadas: se mueve dentro del editor.
const CAP = $('cap'), ctxs = new Map(); let target = '', cx = { text: '', atts: [] }; ctxs.set('', cx);
function useFor(id) {
  if (id !== target) {
    stopMic(); recorder?.stop(); cx.text = $('txt').value;
    if (target && !recorder && !gem && !cx.text.trim() && !cx.atts.length) ctxs.delete(target);
    target = id; if (!ctxs.has(id)) ctxs.set(id, { text: '', atts: [] }); cx = ctxs.get(id);
    $('txt').value = cx.text; renderAtts();
  }
  capUi(); grow();
}
function capUi() {
  const busy = target && running.has(target);
  $('txt').placeholder = !target ? 'Escribe o dicta' : kv.smart ? 'Añade algo o pide un cambio' : 'Añade algo más';
  $('txt').setAttribute('aria-label', target ? 'Añadir a esta nota' : 'Nueva nota');
  $('save').textContent = busy ? 'Pensando…' : target ? 'Añadir' : 'Guardar'; $('save').disabled = !!busy;
}
const draft = v => { if (target) return; try { v === undefined ? $('txt').value = localStorage.mnDraft || '' : localStorage.mnDraft = v; } catch {} };
function grow() { const t = $('txt'); t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; }
function renderAtts() { $('atts').innerHTML = cx.atts.map((a, i) => `<button type="button" data-i="${i}" aria-label="Quitar adjunto">${a.type.startsWith('image/') ? `<img src="${a.url}" alt="">` : svg('wave')}</button>`).join(''); }
async function takeFiles() {
  const own = cx, mine = own.atts, files = []; own.atts = []; renderAtts();
  try { for (const a of mine) { const id = uid(); await putFile(id, a.blob); files.push({ id, type: a.type }); } return files; }
  catch { own.atts = mine; renderAtts(); toast('No hay espacio para guardar el adjunto.'); return null; }
}
// Añadir a una nota ya creada, con las mismas opciones que al crearla
async function addTo(id, voice) {
  const own = cx, text = $('txt').value.trim(); if (running.has(id)) return;
  if (!text && !own.atts.length) { if (kv.smart && byId(id).text.trim()) return void await transform(id, ''); return $('txt').focus(); }
  const files = await takeFiles(); if (!files) return;
  const put = t => { own.text = t; if (cx === own) { $('txt').value = t; grow(); } }; put('');
  const had = byId(id); if (files.length) await save(had, { files: [...(had.files || []), ...files] });
  let ok = true;
  if (text && kv.smart && had.text.trim()) { ok = await transform(id, text); if (!ok && !own.text && !$('txt').value) put(text); }
  else if (text) {
    const old = byId(id).text; let now;
    if (editor && target === id) now = editor.insert(text, voice); // onChange ya la guarda
    else { now = old.trimEnd() + (old.trim() ? ' ' : '') + text; await save(had, { text: now, _ai: null }); }
    if (kv.smart) ok = await transform(id, '');
    else toast('Añadido', 'Deshacer', async () => { if (byId(id).text === now) await save(had, { text: old }); refreshEd(id); render(); });
  } else toast('Adjunto añadido');
  const it = byId(id);
  if (ok && kv.ai && it.text.trim() && !it.folder && !it.sug) { const t = it.text, s = await suggest(t, id), n = byId(id); if (n.due) Object.assign(s, { kind: 'tarea', due: n.due, time: n.time, rep: n.rep }); if (n.text === t && !n.folder && !n.sug && (s.folderName || s.kind !== n.kind || s.due !== (n.due || null))) { const w = await save(n, { sug: s }); if (kv.direct) await applySug(w); } }
  refreshEd(id);
}
async function capture(voice) {
  if (target) return addTo(target, voice);
  const text = $('txt').value.trim(); if (!text && !cx.atts.length) { $('txt').focus(); return; }
  const files = await takeFiles(); if (!files) return;
  $('txt').value = ''; cx.text = ''; draft(''); grow();
  const inFolder = view.startsWith('f:') ? view.slice(2) : null;
  const kind = view === 'tareas' ? 'tarea' : view === 'ideas' ? 'idea' : 'nota';
  $('q').value = '';
  let it = await save({ id: uid(), t: 'item', kind, text, folder: inFolder, due: null, time: null, rep: null, done: null, pin: false, files, sug: null, created: Date.now() });
  if (view === 'papelera') view = 'todas';
  render(); document.querySelector('main').scrollTop = 0;
  if (kv.smart && text) return void transform(it.id, '', inFolder);
  if (kv.ai && text) {
    const s = await suggest(text, it.id, inFolder), now = byId(it.id);
    if (!now || now.text !== text || now.trash) return; // la persona ya la ha cambiado
    // si no aporta nada, no se pregunta
    if (s.kind === now.kind && !s.due && (!s.folderName || s.folder === now.folder)) return toast('Guardada');
    if (kv.direct) {
      it = await applySug(now, s); render();
      toast(`Guardada: ${sugText({ ...s, folder: it.folder }).replace(/<[^>]+>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n))}`, 'Cambiar', () => edit(it.id));
    } else { await save(now, { sug: s }); render(); }
  } else toast('Guardada');
}
$('cap').onsubmit = e => { e.preventDefault(); if (gem) { gem.save = true; if (recorder) recorder.stop(); return; } stopMic(); capture(); };
$('txt').oninput = () => { grow(); draft($('txt').value); };
$('txt').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('cap').requestSubmit(); } };
$('txt').onpaste = e => { const f = [...e.clipboardData.files].filter(f => f.type.startsWith('image/')); if (f.length) { e.preventDefault(); addImages(f); } };
$('atts').onclick = e => { const b = e.target.closest('[data-i]'); if (b) { cx.atts.splice(+b.dataset.i, 1); renderAtts(); } };
async function shrink(file) {
  const bm = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 1800 / Math.max(bm.width, bm.height));
  const c = document.createElement('canvas'); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bm, 0, 0, c.width, c.height); bm.close();
  return new Promise((ok, ko) => c.toBlob(b => b ? ok(b) : ko(), 'image/jpeg', .82));
}
async function addImages(fs) { const own = cx; for (const f of fs) try { const blob = await shrink(f); own.atts.push({ blob, type: blob.type, url: URL.createObjectURL(blob) }); } catch { toast('No puedo abrir esa imagen.'); } renderAtts(); }
$('pic').onclick = () => $('file').click();
$('file').onchange = async e => { await addImages([...e.target.files]); e.target.value = ''; };
$('ai').onchange = e => setKv('ai', e.target.checked);
$('smart').onchange = e => { if (e.target.checked && !aiReady()) { e.target.checked = false; return settings('ia'); } setKv('smart', e.target.checked); capUi(); if (e.target.checked) toast('La IA dará forma a lo que dictes o escribas.'); };

// ---------- Dictado ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let sr = null, micOn = false, heard = false, before = '';
const live = t => { $('live').hidden = !t; $('live').textContent = t || ''; };
const local = async () => { try { return await SR.available({ langs: [kv.lang], processLocally: true }); } catch { return 'unavailable'; } };
function micUi() { const on = micOn || (gem && recorder), busy = gem && !recorder; $('mic').disabled = !!busy; $('mic').className = on ? 'mic on' : 'mic'; $('mic').innerHTML = busy ? svg('mic') + 'Espera…' : on ? svg('stop') + 'Parar' : svg('mic') + 'Dictar'; $('lang').textContent = kv.lang === 'es-ES' ? 'ES' : 'EN'; $('lang').title = 'Idioma del dictado'; ed.classList.toggle('hear', !!(on || busy)); }
function stopMic() { micOn = false; try { sr?.abort(); } catch {} sr = null; micUi(); live(''); }
async function dictate() {
  if (micOn) { micOn = false; try { sr?.stop(); } catch {} return; }
  if (gem) { recorder?.stop(); return; }
  if (recorder) return;
  if (kv.gemini && !PREVIEW && !kv.privateMic && !(kv.gemBlock > Date.now())) {
    if (navigator.onLine) return record(true);
    toast('Sin conexión no puedo transcribir. Grabo la voz: luego podrás pulsar Transcribir dentro de la nota.'); return record();
  }
  if (!SR) return toast('Este navegador no permite dictar. Usa el micrófono del teclado o graba una nota de voz.');
  const loc = await local(), onDevice = loc === 'available';
  if (kv.privateMic && !onDevice) { toast('El dictado privado no está disponible aquí. Grabo la voz en su lugar.'); return record(); }
  if (!onDevice && !navigator.onLine) { toast('Sin conexión no puedo transcribir. Grabo la voz en su lugar.'); return record(); }
  speechSynthesis?.cancel(); before = $('txt').value.trim(); heard = false; micOn = true; micUi(); live('Te escucho…'); listen(onDevice);
}
function listen(onDevice) {
  const r = sr = new SR(); let got = '', err = '';
  r.lang = kv.lang; r.interimResults = true; r.continuous = false; if (onDevice) r.processLocally = true;
  const put = t => { $('txt').value = [before, t].filter(Boolean).join(' '); grow(); };
  r.onresult = e => {
    if (sr !== r) return;
    // Chrome en Android repite la frase acumulada en cada resultado
    const all = [...e.results].map(x => x[0].transcript.trim()).filter(Boolean);
    got = all.reduce((a, t) => t.startsWith(a) ? t : a.endsWith(t) ? a : a + ' ' + t, '').trim(); put(got);
  };
  r.onerror = e => { err = e.error; };
  r.onend = () => {
    if (sr !== r) return;
    if (got) { before = before ? before + ' ' + got : target ? got : got[0].toUpperCase() + got.slice(1); $('txt').value = before; grow(); draft(before); heard = true; }
    if (micOn && got && !err) return listen(onDevice); // una pausa corta no corta el dictado
    sr = null; micOn = false; micUi(); live('');
    if (['not-allowed', 'service-not-allowed'].includes(err)) return toast(PREVIEW ? 'Aquí no hay acceso al micrófono. En la app instalada sí lo tendrás.' : 'Da permiso al micrófono en los ajustes del navegador para dictar.');
    if (err === 'network') toast('La transcripción necesita conexión. Prueba la nota de voz.');
    else if (err === 'audio-capture') toast('No encuentro ningún micrófono.');
    else if (err === 'language-not-supported') toast('Este idioma no está disponible para dictar aquí.');
    if (heard && kv.quick) capture(true); else if (!heard && (!err || err === 'no-speech')) toast('No he oído nada.');
  };
  try { r.start(); } catch { stopMic(); toast('No he podido empezar a dictar.'); }
}
$('mic').onclick = dictate; CAP.addEventListener('pointerdown', e => { if (e.target.closest('#mic,#lang')) e.preventDefault(); }); // no quitar el cursor de la nota
$('lang').onclick = () => { if (micOn || gem) return; setKv('lang', kv.lang === 'es-ES' ? 'en-US' : 'es-ES'); micUi(); toast(kv.lang === 'es-ES' ? 'Dictado en español' : 'Dictation in English'); };

// Graba. Con dict = true, al parar se transcribe con Gemini; si algo falla, el audio se queda en la nota.
let recorder = null, gem = null;
async function record(dict) {
  if (recorder) return recorder.stop();
  if (micOn || gem) return;
  if (dict) { gem = { save: false }; speechSynthesis?.cancel(); }
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch { gem = null; micUi(); return toast(PREVIEW ? 'Aquí no hay acceso al micrófono. En la app instalada sí lo tendrás.' : 'No tengo permiso para usar el micrófono.'); }
  const own = cx, parts = [], r = recorder = new MediaRecorder(stream, { audioBitsPerSecond: 32000 }), t0 = Date.now(), type = (r.mimeType || 'audio/webm').split(';')[0];
  let free, awake, saved = Date.now(), over = false; navigator.locks?.request('mynotes-rec', () => new Promise(ok => { free = ok; if (over) ok(); }));
  navigator.wakeLock?.request('screen').then(l => { awake = l; if (over) l.release(); }, () => {}); // que la pantalla no se apague a medias
  const tick = () => { const s = Math.floor((Date.now() - t0) / 1000); live(`${dict ? 'Te escucho' : 'Grabando'} ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}. ${dict ? 'Haz las pausas que quieras y pulsa Parar al acabar.' : 'Pulsa otra vez para terminar.'}`); }; tick();
  const iv = setInterval(tick, 500);
  r.ondataavailable = e => {
    if (e.data.size) parts.push(e.data);
    if (!over && Date.now() - saved > 5000) { saved = Date.now(); putFile('dictado', new Blob(parts, { type })).catch(() => {}); } // por si el móvil cierra la app
  };
  r.onstop = async () => {
    clearInterval(iv); stream.getTracks().forEach(t => t.stop()); recorder = null; over = true; $('rec').classList.remove('on'); awake?.release();
    const blob = new Blob(parts, { type });
    try { if (blob.size) { if (idb) await putFile('dictado', blob).catch(() => {}); await (dict ? finishDictation(own, blob) : keepAudio(own, blob)); } }
    finally { if (dict) gem = null; micUi(); live(''); await dropFile('dictado'); free?.(); }
  };
  if (!dict) $('rec').classList.add('on'); r.start(1000); micUi();
}
const noteOf = own => [...ctxs].find(([, c]) => c === own)?.[0];
async function keepAudio(own, blob, why) {
  own.atts.push({ blob, type: blob.type, url: '' }); renderAtts(); live('');
  if (own !== cx) return toast((why ? why + ' ' : '') + 'La grabación te espera donde la empezaste.');
  if (kv.quick || why) await capture();
  if (why) toast(why + ' He guardado el audio en la nota: ábrela y pulsa Transcribir.');
}
const voiceOpt = () => ({ langs: kv.lang === 'es-ES' ? ['es-ES', 'en-US'] : ['en-US', 'es-ES'], vocab: (kv.vocab || '').split(/[\n,;]+/).map(x => x.trim()).filter(Boolean).slice(0, 100) });
async function finishDictation(own, blob) {
  micUi(); live('Transcribiendo…'); let out;
  try { out = await transcribe(kv.gemini, blob, voiceOpt()); }
  catch (e) {
    const c = e.code || 'fail'; if (!e.code) console.warn(e); gem = null; micUi();
    if (['rate', 'auth'].includes(c)) setKv('gemBlock', Date.now() + (c === 'rate' ? 36e5 : 6e5)); // mientras tanto dicta Chrome
    if (c === 'empty' && blob.size < 40000) return toast(VOICE_MSG.empty);
    return keepAudio(own, blob, VOICE_MSG[c] || VOICE_MSG.fail);
  }
  const force = gem?.save, id = noteOf(own); gem = null; micUi(); live('');
  if (!out.whole) own.atts.push({ blob, type: blob.type, url: '' });
  if (own === cx) {
    $('txt').value = [$('txt').value.trim(), id ? out.text : out.text[0].toUpperCase() + out.text.slice(1)].filter(Boolean).join(' '); grow(); draft($('txt').value); renderAtts();
    if (kv.quick || force) await capture(true);
  } else if (id && byId(id) && !byId(id).trash) { // la nota se cerró mientras se transcribía
    const n = byId(id), files = []; for (const a of own.atts.splice(0)) { const f = uid(); await putFile(f, a.blob); files.push({ id: f, type: a.type }); }
    await save(byId(id), { text: n.text.trimEnd() + (n.text.trim() ? ' ' : '') + out.text, files: [...(n.files || []), ...files] }); render(); toast('Lo dictado ya está en la nota que has cerrado.');
  } else { own.text = [own.text.trim(), out.text].filter(Boolean).join(' '); if (!id) try { localStorage.mnDraft = own.text; } catch {} toast('Lo dictado te espera en la franja amarilla de la lista.'); }
  if (!out.whole) toast('La transcripción ha quedado incompleta. He guardado también el audio.');
}
// Una grabación que se quedó a medias porque se cerró la app
async function rescue() {
  const go = async lock => {
    if (!lock) return; const blob = await getFile('dictado'); if (!blob) return;
    const f = uid(); await putFile(f, blob); await save({ id: uid(), t: 'item', kind: 'nota', text: '', folder: null, due: null, time: null, rep: null, done: null, pin: false, files: [{ id: f, type: blob.type }], sug: null, created: Date.now() });
    await dropFile('dictado'); render(); toast('He recuperado una grabación que se quedó a medias.');
  };
  try { navigator.locks ? await navigator.locks.request('mynotes-rec', { ifAvailable: true }, go) : await go(true); } catch (e) { console.warn(e); }
}
$('rec').onclick = () => record();

// ---------- Lectura en voz alta ----------
function speak(text, btn) {
  const S = window.speechSynthesis; if (!S) return toast('Este dispositivo no puede leer en voz alta.');
  const reset = () => { btn.innerHTML = svg('say') + 'Leer'; };
  if (S.speaking || S.pending) { S.cancel(); return reset(); }
  // frases sueltas: Chrome corta las lecturas largas, y así cada una va en su idioma
  const parts = (text.replace(/https?:\/\/\S+/g, 'enlace').match(/[^.!?\n]+[.!?]*/g) || []).map(s => s.trim()).filter(Boolean), vs = S.getVoices(), main = langOf(text);
  if (!parts.length) return;
  parts.forEach((p, i) => { const u = new SpeechSynthesisUtterance(p), l = p.split(' ').length > 3 ? langOf(p) : main, own = vs.filter(v => v.lang.toLowerCase().startsWith(l)); u.lang = l === 'es' ? 'es-ES' : 'en-US'; const v = own.find(v => v.localService && v.lang.replace('_', '-') === u.lang) || own.find(v => v.localService); if (v) u.voice = v; if (i === parts.length - 1) u.onend = reset; u.onerror = reset; S.speak(u); });
  btn.innerHTML = svg('stop') + 'Parar';
}

// ---------- Acciones de la lista ----------
const trash = async it => { await save(it, { trash: Date.now(), sug: null }); render(); toast('En la papelera', 'Deshacer', async () => { await save(it, { trash: null }); render(); }); };
async function kill(it) { for (const f of it.files || []) await dropFile(f.id); await save(it, { dead: true, text: '', sug: null }); }
async function toggleDone(it) {
  if (it.rep && it.due && !it.done) {
    const old = it.due, due = nextDue(it.due, it.rep); await save(it, { due, nag: null }); render();
    return toast(`Hecha. La siguiente: ${dayLabel(due).toLowerCase()}`, 'Deshacer', async () => { await save(it, { due: old }); render(); });
  }
  await save(it, { done: it.done ? null : Date.now() }); render();
}
$('list').onclick = async e => {
  if (e.target.closest('[data-more]')) { shown += 100; return render(); }
  if (e.target.closest('[data-empty]')) return sure(e.target, async () => { for (const i of recs().filter(r => r.trash)) await kill(i); render(); });
  const d = e.target.closest('[data-do]'), a = e.target.closest('article'); if (!d || !a) return;
  const it = byId(a.dataset.id);
  if (d.dataset.do === 'open') edit(it.id);
  if (d.dataset.do === 'done') toggleDone(it);
  if (d.dataset.do === 'yes') { await applySug(it); render(); toast('Clasificada', 'Deshacer', async () => { await save(it, { kind: it.kind, folder: it.folder, due: it.due, time: it.time, rep: it.rep, sug: it.sug }); render(); }); }
  if (d.dataset.do === 'ai') transform(it.id);
  if (d.dataset.do === 'noai') { await write({ ...it, _ai: null }); render(); }
  if (d.dataset.do === 'no') { await save(it, { sug: null }); render(); }
};
// Segundo toque para confirmar lo que no se puede deshacer
function sure(btn, fn, q = 'Pulsa otra vez para borrar') { if (btn.dataset.sure) return fn(); const t = btn.textContent; btn.dataset.sure = 1; btn.textContent = q; setTimeout(() => { delete btn.dataset.sure; btn.textContent = t; }, 4000); }
const nav = on => document.body.classList.toggle('nav', on);
$('menu').innerHTML = svg('menu'); $('menu').onclick = () => nav(true); $('shade').onclick = () => nav(false);
$('find').firstElementChild.innerHTML = svg('find'); $('rec').innerHTML = svg('wave'); $('pic').innerHTML = svg('pic');
$('q').oninput = () => { shown = 100; render(); };
$('side').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.v) { view = b.dataset.v; shown = 100; $('q').value = ''; nav(false); render(); document.querySelector('main').scrollTop = 0; }
  else if ('new' in b.dataset) { nav(false); folderDialog(); } else if (b.dataset.ren) { nav(false); folderDialog(byId(b.dataset.ren)); } else if ('set' in b.dataset) { nav(false); settings(); }
};
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') nav(false);
  if (e.target.matches('input,textarea,select') || document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === '/') { e.preventDefault(); $('q').focus(); } if (e.key === 'n') { e.preventDefault(); $('txt').focus(); } if (e.key === 'd') { e.preventDefault(); dictate(); }
});

// ---------- Editor ----------
let editor = null; const ed = $('ed'); let refreshEd = () => {};
function edit(id) {
  let it = byId(id); if (!it) return;
  const upd = async p => { it = await save(it, p); };
  editor?.destroy(); editor = null; const cal = () => ({ ...it, text: plain(it.text) });
  refreshEd = x => { if (ed.open && x === id) { it = byId(id); draw(); } };
  const draw = async () => {
    const typing = document.activeElement === $('txt'), writing = editor?.focused();
    ed.innerHTML = `<div class="top"><button class="ic" data-x aria-label="Cerrar">${svg('x')}</button><span class="sp"></span><button class="btn" data-say>${svg('say')}Leer</button><button class="ic" data-pin aria-label="Fijar arriba" aria-pressed="${!!it.pin}">${svg('pin')}</button><button class="ic" data-del aria-label="Borrar">${svg('bin')}</button></div>
    <div class="in"><div id="blk"></div>
    ${it.raw && it.raw !== it.text ? `<details><summary>Ver el texto original</summary><p>${esc(it.raw)}</p><button class="btn" data-raw>Volver al original</button></details>` : ''}
    ${it.sug ? `<div class="sug"><span>${sugText(it.sug)}</span><button class="yes" data-yes>Aceptar</button><button data-no>No</button></div>` : ''}
    <div class="pics">${(it.files || []).map(f => `<div>${f.type.startsWith('image/') ? `<img data-file="${esc(f.id)}" alt="Foto adjunta">` : `<audio controls data-file="${esc(f.id)}"></audio>${PREVIEW || it.trash ? '' : `<button class="btn" data-tr="${esc(f.id)}">Transcribir</button>`}`}<button class="ic" data-rm="${esc(f.id)}" aria-label="Quitar adjunto">${svg('x')}</button></div>`).join('')}</div>
    <div class="seg">${[['nota', 'Nota'], ['idea', 'Idea'], ['tarea', 'Tarea']].map(([k, n]) => `<button data-k="${k}" aria-pressed="${it.kind === k}">${n}</button>`).join('')}</div>
    <div class="fld"><label>Carpeta<select id="ef"><option value="">Sin carpeta</option>${folders().map(f => `<option value="${esc(f.id)}" ${f.id === it.folder ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}<option value="+">Nueva carpeta…</option></select></label><label id="enl" hidden>Nombre de la carpeta<input id="en" maxlength="60"></label></div>
    ${it.kind === 'tarea' ? `<div class="fld"><label>Día<input type="date" id="edd" value="${esc(it.due || '')}"></label><label>Hora<input type="time" id="edt" value="${esc(it.time || '')}"></label><label>Repetir<select id="edr">${[['', 'No'], ['d', 'Cada día'], ['w', 'Cada semana'], ['m', 'Cada mes']].map(([v, n]) => `<option value="${v}" ${v === (it.rep || '') ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>` : ''}
    <div class="acts"><button class="btn" data-off hidden>Desmarcar todo</button>${it.kind === 'tarea' && it.due ? `<a class="btn" id="gcal" target="_blank" rel="noopener noreferrer" href="${esc(googleUrl(cal()))}">Añadir a Google Calendar</a><button class="btn" data-ics>Otro calendario</button>` : ''}${it.sug ? '' : '<button class="btn" data-sug>Clasificar por mí</button>'}${it.trash ? '<button class="btn pri" data-back>Restaurar</button>' : ''}</div></div>
    <div id="tools"><div class="tb" hidden>${[['row', 'Añadir fila'], ['col', 'Añadir columna'], ['norow', 'Quitar fila'], ['nocol', 'Quitar columna']].map(([k, n]) => `<button type="button" class="btn" data-t="${k}">${n}</button>`).join('')}</div>${it.trash ? '' : `<button type="button" class="ic" data-mic aria-label="Dictar donde está el cursor" title="Dictar aquí">${svg('mic')}</button>`}${[['h', 'Título'], ['ul', 'Lista'], ['ol', 'Lista numerada'], ['check', 'Casillas'], ['table', 'Tabla']].map(([k, n]) => `<button type="button" class="ic" data-to="${k}" aria-label="${n}" title="${n}">${svg(k === 'check' ? 'tarea' : k)}</button>`).join('')}<button type="button" class="ic" data-undo aria-label="Deshacer" title="Deshacer">${svg('undo')}</button></div>`;
    if (it.trash) document.body.append(CAP); else ed.append(CAP); useFor(it.trash ? '' : id); if (typing) $('txt').focus();
    hydrate(ed); if (T.className) ed.append(T);
    // el editor se conserva entre redibujados: así no se pierden el cursor ni el historial de deshacer
    if (editor) { $('blk').replaceWith(editor.root); editor.bind($('tools')); if (editor.md() !== it.text) editor.set(it.text); if (writing) editor.focus(); }
    else editor = mount($('blk'), $('tools'), it.text, t => { it = { ...it, text: t }; upd({ text: t, _ai: null }); const g = $('gcal'); if (g) g.href = googleUrl(cal()); });
    $('ef').onchange = async e => { if (e.target.value === '+') { $('enl').hidden = false; $('en').focus(); } else { $('enl').hidden = true; await upd({ folder: e.target.value || null }); } };
    $('en').onchange = async e => { const id = await ensureFolder(e.target.value); if (id) { await upd({ folder: id }); draw(); } };
    if ($('edd')) { $('edd').onchange = async e => { await upd({ due: e.target.value || null, ...(e.target.value ? {} : { time: null, rep: null }), nag: null }); draw(); }; $('edt').onchange = async e => { await upd({ time: e.target.value || null, due: it.due || (e.target.value ? today() : null), nag: null }); draw(); }; $('edr').onchange = async e => { await upd({ rep: e.target.value || null, due: it.due || (e.target.value ? today() : null) }); draw(); }; }
  };
  ed.onclick = async e => {
    if (e.target === ed) return ed.close();
    const b = e.target.closest('button'); if (!b) return; const D = b.dataset;
    if (D.tr) {
      if (!kv.gemini) return settings('voz'); if (!navigator.onLine) return toast(VOICE_MSG.offline);
      b.disabled = true; b.textContent = 'Transcribiendo…';
      try {
        const blob = await getFile(D.tr); if (!blob) throw new VoiceError('fail'); const out = await transcribe(kv.gemini, blob, voiceOpt()); setKv('gemBlock', 0);
        if (editor && target === id) editor.insert(out.text, true); else { const n = byId(id); await save(n, { text: n.text.trimEnd() + (n.text.trim() ? ' ' : '') + out.text }); render(); }
        toast(out.whole ? 'Transcrito. El audio sigue en la nota por si quieres comprobarlo.' : 'La transcripción ha quedado incompleta.');
      } catch (e) { if (!e.code) console.warn(e); toast(VOICE_MSG[e.code] || VOICE_MSG.fail); }
      b.disabled = false; b.textContent = 'Transcribir'; return;
    }
    if ('mic' in D) return dictate(); if ('off' in D) editor.uncheck(); if ('x' in D) ed.close(); if ('say' in D) speak(plain(it.text), b); if ('pin' in D) { await upd({ pin: !it.pin }); draw(); }
    if ('del' in D) { if (it.trash) return sure(b, async () => { await kill(it); ed.close(); }, '¿Borrar?'); ed.close(); trash(it); }
    if (D.k) { await upd({ kind: D.k, ...(D.k === 'tarea' ? {} : { due: null, time: null, rep: null, done: null }) }); draw(); }
    if (D.rm) sure(b, async () => { await upd({ files: it.files.filter(f => f.id !== D.rm), gone: [...(it.gone || []), D.rm] }); await dropFile(D.rm); draw(); }, '¿Quitar?');
    if ('yes' in D) { it = await applySug(it); draw(); } if ('no' in D) { await upd({ sug: null }); draw(); }
    if ('sug' in D) { const s = await suggest(it.text, it.id); if (s.kind === it.kind && s.due === it.due && (!s.folderName || s.folder === it.folder)) return toast('No tengo una propuesta mejor.'); await upd({ sug: s }); draw(); }
    if ('raw' in D) { await upd({ text: it.raw }); draw(); }
    if ('back' in D) { await upd({ trash: null }); draw(); } if ('ics' in D) download('tarea.ics', new Blob([ics(cal())], { type: 'text/calendar' }));
  };
  ed.showModal(); draw(); ed.focus();
}
ed.onclose = () => { if (ed.open) return; editor?.destroy(); editor = null; document.body.append(T, CAP); const left = $('txt').value.trim() || cx.atts.length; useFor(''); if (left) toast('Has dejado algo sin añadir. Sigue ahí al volver a abrir la nota.'); window.speechSynthesis?.cancel(); render(); };

async function download(filename, blob) {
  if (PREVIEW) { const d = await window.claude?.use?.('downloads'); if (!d) return toast('Aquí no se pueden descargar archivos.'); try { await d.save({ filename, data: blob }); } catch { toast('Descarga cancelada.'); } return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// ---------- Carpetas y ajustes ----------
const set = $('set');
const top = t => `<div class="top"><h2>${t}</h2><button class="ic" data-x aria-label="Cerrar">${svg('x')}</button></div>`;
function folderDialog(f) {
  set.innerHTML = top(f ? 'Editar carpeta' : 'Nueva carpeta') + `<form class="in"><label class="lab">Nombre<input id="fn" maxlength="60" required value="${esc(f?.name || '')}"></label><div class="acts"><button class="btn pri">Guardar</button>${f ? '<button type="button" class="btn red" data-delf>Borrar carpeta</button>' : ''}</div>${f ? '<p>Si la borras, sus notas pasan a «Sin carpeta».</p>' : ''}</form>`;
  set.querySelector('form').onsubmit = async e => {
    e.preventDefault(); const name = $('fn').value.trim(); if (!name) return;
    const twin = folders().find(x => norm(x.name) === norm(name) && x.id !== f?.id); if (twin) return toast('Ya hay una carpeta con ese nombre.');
    if (f) await save(f, { name }); else view = 'f:' + await ensureFolder(name); set.close();
  };
  set.onclick = async e => {
    if (e.target === set || e.target.closest('[data-x]')) return set.close();
    if (e.target.closest('[data-delf]')) sure(e.target, async () => { for (const i of recs().filter(r => r.folder === f.id)) await save(i, { folder: null }); await save(f, { dead: true }); set.close(); });
  };
  set.showModal(); $('fn').focus();
}
set.onclose = () => { (ed.open ? ed : document.body).append(T); capUi(); render(); };
async function settings(go) {
  const loc = SR ? await local() : 'unavailable'; await checkNano();
  const sw = (k, t) => `<label class="sw">${t}<input type="checkbox" data-kv="${k}" ${kv[k] ? 'checked' : ''}><i></i></label>`;
  const S = kv.sync;
  set.innerHTML = top('Ajustes') + `<div class="in">
  <section><h3>Clasificación</h3>${sw('ai', 'Proponer tipo, fecha y carpeta')}${sw('direct', 'Aplicarla sin preguntar')}
  ${nano.state === 'available' ? sw('nano', 'Usar la IA integrada de Chrome') : nano.state !== 'unavailable' ? '<button class="btn" id="getn">Descargar la IA de Chrome</button>' : ''}
  <p>Todo se calcula en este dispositivo y aprende de cómo ordenas tus notas.</p></section>
  <section id="sia"><h3>IA que transforma tus notas</h3>${PREVIEW ? '<p>En esta vista previa responde Claude con tu cuenta. En la app instalada se usa Groq, que es gratis.</p>' : kv.groq ? '<p>Conectada a Groq. Solo se le envía la nota cuando activas «Con IA» o pides un cambio, junto con los nombres de tus carpetas.</p><div class="acts"><button class="btn" id="goff">Quitar la clave</button></div>' : `<p>Usa Groq, gratis y sin tarjeta. Solo recibe las notas que tú le mandes, con los nombres de tus carpetas.</p>
  <ol><li><a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer">Crea una clave en Groq</a> y cópiala.</li><li>Activa <a href="https://console.groq.com/settings/data-controls" target="_blank" rel="noopener noreferrer">Zero Data Retention</a> para que no guarde nada.</li><li>Pega la clave aquí.</li></ol>
  <form id="gf" class="in flat"><label class="lab">Clave de Groq<input id="gk" type="password" required autocomplete="off" placeholder="gsk_…"></label><button class="btn pri">Conectar la IA</button><p class="err" id="ge"></p></form>`}</section>
  <section id="svoz"><h3>Voz</h3>${PREVIEW ? '' : kv.gemini ? `<p>Dictas con Gemini Transcribe. Si se agota el cupo gratuito, durante una hora dicta Chrome.</p>
  <label class="lab">Palabras que debe reconocer, separadas por comas<textarea id="voc" rows="2" placeholder="Nombres, marcas, términos de tu trabajo">${esc(kv.vocab || '')}</textarea></label><div class="acts"><button class="btn" id="voff">Quitar la clave de Gemini</button></div>` : `<p>Gemini Transcribe reconoce mejor los dictados largos y no se corta en las pausas. Es gratis con una clave tuya. En el plan gratuito Google puede usar el audio para mejorar sus productos, así que no dictes nada confidencial.</p>
  <ol><li><a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Crea una clave en Google AI Studio</a> y cópiala.</li><li>Pégala aquí.</li></ol>
  <form id="vf" class="in flat"><label class="lab">Clave de Gemini<input id="vk" type="password" required autocomplete="off"></label><button class="btn pri">Conectar Gemini</button><p class="err" id="ve"></p></form>`}
  ${sw('quick', 'Guardar al terminar de dictar')}${sw('privateMic', 'Dictar solo si la voz no sale del dispositivo')}
  <p>${kv.gemini && !PREVIEW ? 'Para algo confidencial, usa el micrófono del teclado con el idioma descargado, o graba una nota de voz.' : loc === 'available' ? 'Aquí la transcripción se hace en el propio dispositivo.' : 'En este navegador, la voz se envía al servicio de su fabricante para transcribirla (en Chrome, Google). Para algo confidencial, usa el micrófono del teclado con el idioma descargado, o graba una nota de voz.'}</p>${['downloadable', 'downloading'].includes(loc) ? '<button class="btn" id="getv">Descargar dictado privado</button>' : ''}</section>
  <section><h3>Avisos</h3>${'Notification' in window && !PREVIEW ? sw('notify', 'Avisarme de las tareas con hora') : ''}<p>Los avisos solo saltan con la app abierta. Para que suene siempre, añade la tarea a tu calendario desde la propia tarea.</p></section>
  <section><h3>Sincronizar</h3>${PREVIEW ? '<p>Disponible en la app instalada.</p>' : S ? `<p>Conectado a ${esc(S.repo)}. ${esc(syncMsg)}</p><div class="acts"><button class="btn pri" id="snow">Sincronizar ahora</button><button class="btn" id="soff">Desconectar</button></div>` : `<p>Tus notas se cifran aquí antes de subir a tu repositorio privado de GitHub. Si olvidas la contraseña, nadie puede recuperarlas.</p>
  <form id="sf" class="in flat"><label class="lab">Repositorio privado<input id="sr" placeholder="usuario/mynotes-datos" required pattern="[\\w.\\-]+/[\\w.\\-]+" autocapitalize="none"></label><label class="lab">Token de GitHub<input id="stk" type="password" required autocomplete="off"></label><label class="lab">Contraseña de cifrado, la misma en todos tus dispositivos<input id="sp" type="password" minlength="10" required autocomplete="new-password"></label><button class="btn pri">Conectar</button><p class="err" id="se"></p></form>`}</section>
  <section><h3>Copia de seguridad</h3><p>El archivo no va cifrado: guárdalo en un sitio seguro. Al importar también puedes elegir archivos .txt, por ejemplo los exportados de Samsung Notes.</p><div class="acts"><button class="btn" id="exp">Guardar copia</button><button class="btn" id="imp">Importar</button><input type="file" id="impf" accept=".json,.txt,.md" multiple hidden></div></section></div>`;
  set.onclick = e => { if (e.target === set || e.target.closest('[data-x]')) set.close(); };
  set.querySelectorAll('[data-kv]').forEach(c => c.onchange = async () => {
    if (c.dataset.kv === 'notify' && c.checked && await Notification.requestPermission() !== 'granted') { c.checked = false; return toast('El navegador no permite avisos de esta app.'); }
    setKv(c.dataset.kv, c.checked); $('ai').checked = !!kv.ai;
  });
  if ($('getv')) $('getv').onclick = async e => { const b = e.target; b.disabled = true; b.textContent = 'Descargando…'; let ok = false; try { ok = await SR.install({ langs: [kv.lang], processLocally: true }); } catch {} toast(ok ? 'Dictado privado listo' : 'No se ha podido descargar.'); if (set.open) { set.close(); settings(); } };
  if ($('getn')) $('getn').onclick = async e => { const b = e.target; b.disabled = true; b.textContent = 'Descargando…'; try { nano.session = await LanguageModel.create({ ...nanoOpt, monitor: m => m.addEventListener('downloadprogress', p => b.textContent = `Descargando ${Math.round(p.loaded * 100)} %`) }); setKv('nano', true); toast('IA de Chrome lista'); } catch { toast('No se ha podido descargar.'); } if (set.open) { set.close(); settings(); } };
  if ($('sf')) $('sf').onsubmit = async e => { e.preventDefault(); const b = e.submitter; b.disabled = true; b.textContent = 'Conectando…'; $('se').textContent = ''; try { const c = await connect({ repo: $('sr').value.trim(), token: $('stk').value.trim(), pass: $('sp').value }); await setKv('sync', c); set.close(); await sync(); toast(syncMsg); } catch (x) { $('se').textContent = x.status || !(x instanceof TypeError) ? x.message : 'No hay conexión con GitHub.'; b.disabled = false; b.textContent = 'Conectar'; } };
  if ($('snow')) $('snow').onclick = async () => { set.close(); await sync(); toast(syncMsg); };
  if ($('soff')) $('soff').onclick = e => sure(e.target, async () => { await setKv('sync', null); for (const r of [...mem.values()]) await write({ ...r, _sha: undefined, _dirty: true }); set.close(); }, 'Pulsa otra vez para desconectar');
  if ($('gf')) $('gf').onsubmit = async e => { e.preventDefault(); const b = e.submitter, k = $('gk').value.trim(); b.disabled = true; $('ge').textContent = ''; try { await checkKey(k); await setKv('groq', k); await setKv('smart', true); $('smart').checked = true; set.close(); toast('IA conectada. «Con IA» está activado.'); resumeAi(); } catch (x) { $('ge').textContent = x.code === 'auth' ? 'Groq no acepta esa clave.' : 'No he podido conectar con Groq.'; b.disabled = false; } };
  if ($('vf')) $('vf').onsubmit = async e => { e.preventDefault(); const b = e.submitter, k = $('vk').value.trim(); b.disabled = true; $('ve').textContent = ''; try { await checkGemini(k); await setKv('gemini', k); setKv('gemBlock', 0); set.close(); toast('Gemini conectado. Ya puedes dictar con él.'); } catch (x) { $('ve').textContent = x.code === 'auth' ? 'Google no acepta esa clave.' : 'No he podido conectar con Gemini.'; b.disabled = false; } };
  if ($('voc')) $('voc').onchange = e => setKv('vocab', e.target.value);
  if ($('voff')) $('voff').onclick = async () => { await setKv('gemini', null); set.close(); toast('Clave borrada de este dispositivo.'); };
  if ($('goff')) $('goff').onclick = async () => { await setKv('groq', null); await setKv('smart', false); $('smart').checked = false; set.close(); toast('Clave borrada de este dispositivo.'); };
  $('exp').onclick = async () => {
    const out = { app: 'mynotes', v: 1, recs: recs().map(r => Object.fromEntries(Object.entries(r).filter(([k]) => k[0] !== '_'))), files: {} };
    for (const r of recs()) for (const f of r.files || []) { const b = await getFile(f.id); if (b) out.files[f.id] = { type: b.type, data: b64(new Uint8Array(await b.arrayBuffer())) }; }
    download(`mynotes-${today()}.json`, new Blob([JSON.stringify(out)], { type: 'application/json' }));
  };
  $('imp').onclick = () => $('impf').click();
  $('impf').onchange = async e => { let n = 0, bad = 0; for (const f of e.target.files) try { n += await importFile(f); } catch { bad++; } set.close(); toast(`${n} notas importadas${bad ? `. ${bad} archivos no se han podido leer` : ''}`); };
  if (!set.open) set.showModal();
  if (go) $('s' + go).scrollIntoView();
}
async function importFile(f) {
  const text = await f.text();
  if (!/\.json$/i.test(f.name)) { if (!text.trim()) return 0; await save({ id: uid(), t: 'item', kind: 'nota', text: text.trim(), folder: null, due: null, time: null, rep: null, done: null, pin: false, files: [], sug: null, created: f.lastModified || Date.now() }); return 1; }
  const j = JSON.parse(text); if (j.app !== 'mynotes' || !Array.isArray(j.recs)) throw Error('formato'); let n = 0;
  for (const [id, x] of Object.entries(j.files || {})) await putFile(id, new Blob([unb64(x.data)], { type: /^(image|audio)\//.test(x.type) ? x.type : 'application/octet-stream' }));
  for (const r of j.recs) {
    if (typeof r.id !== 'string' || !['item', 'folder'].includes(r.t)) continue; const old = byId(r.id); if (old && old.updated >= r.updated) continue;
    const it = r.t === 'folder' ? { id: r.id, t: 'folder', name: String(r.name) } : { ...r, text: String(r.text ?? ''), kind: P[r.kind] && ['nota', 'idea', 'tarea'].includes(r.kind) ? r.kind : 'nota', files: Array.isArray(r.files) ? r.files.filter(f => typeof f?.type === 'string') : [] };
    await write({ ...it, updated: r.updated || Date.now(), _dirty: true, _sha: old?._sha }); if (r.t === 'item') n++;
  }
  await tidy(); soonSync(); return n;
}

// ---------- Sincronización ----------
let syncState = '', syncMsg = '', syncing = null, st1;
const store = {
  all: () => [...mem.values()], get: id => mem.get(id), put: write,
  putCopy: r => write({ ...r, id: uid(), text: r.text + '\n\n(Versión de otro dispositivo)', files: [], dead: undefined, trash: null, sug: null, updated: Date.now(), _dirty: true }),
  hasFile: async id => !!(await getFile(id)), getFile: async id => { const b = await getFile(id); return b && { type: b.type, bytes: new Uint8Array(await b.arrayBuffer()) }; },
  putFile: (id, f) => putFile(id, new Blob([f.bytes], { type: f.type })),
  isDeadFile: id => [...mem.values()].some(r => r.gone?.includes(id) || (r.dead && (r.files || []).some(f => f.id === id))),
};
// Dos dispositivos pueden crear la misma carpeta sin conexión: se juntan.
async function tidy() { const seen = new Map(); for (const f of folders().sort((a, b) => a.id < b.id ? -1 : 1)) { const k = norm(f.name); if (!seen.has(k)) seen.set(k, f.id); else { for (const i of recs().filter(r => r.folder === f.id)) await save(i, { folder: seen.get(k) }); await save(f, { dead: true }); } } }
function soonSync() { if (kv.sync) { clearTimeout(st1); st1 = setTimeout(sync, 4000); } }
function sync() {
  if (!kv.sync) return; if (syncing) return syncing;
  const mark = (s, m) => { syncState = s; syncMsg = m; const e = document.querySelector('[data-set] small'); if (e) e.textContent = s; };
  if (!navigator.onLine) { mark('Sin conexión', 'Sin conexión. Se sincronizará al volver.'); return; }
  mark('Sincronizando', '');
  const run = async () => { const n = await syncOnce(kv.sync, store); if (n) { await tidy(); if (!ed.open) render(); } };
  syncing = (navigator.locks ? navigator.locks.request('mynotes-sync', run) : run())
    .then(() => mark('Al día', 'Todo sincronizado.'), e => { mark('Error', e instanceof TypeError ? 'No hay conexión con GitHub.' : e.name === 'OperationError' ? 'Hay datos que no se pueden descifrar con tu contraseña.' : e.message); console.warn(e); }).finally(() => { syncing = null; if ([...mem.values()].some(r => r._dirty) && syncState === 'Al día') soonSync(); });
  return syncing;
}
addEventListener('online', () => { sync(); resumeAi(); }); document.addEventListener('visibilitychange', () => { sync(); if (!document.hidden && !ed.open) render(); });
setInterval(() => document.hidden || sync(), 120000);
if (chan) chan.onmessage = e => { mem.set(e.data.id, e.data); if (!ed.open) render(); };

// ---------- Avisos con la app abierta ----------
const title = i => { const s = summary(i.text); return s.head || s.rest.split('\n')[0]; };
async function nag() {
  const t = today(), hm = new Date().toTimeString().slice(0, 5);
  for (const i of items()) if (i.kind === 'tarea' && !i.done && !i.sug && i.time && i.due === t && i.time <= hm && kv['nag:' + i.id] !== i.due + i.time) {
    setKv('nag:' + i.id, i.due + i.time);
    if (kv.notify && Notification.permission === 'granted') { const reg = await navigator.serviceWorker?.getRegistration(); const o = { body: i.time, tag: i.id, icon: 'icon-192.png' }; try { reg ? await reg.showNotification(title(i).slice(0, 80), o) : new Notification(title(i).slice(0, 80), o); } catch {} }
    toast(`${i.time}: ${title(i).slice(0, 60)}`, 'Ver', () => edit(i.id));
  }
}

// ---------- Arranque ----------
await openDb();
for (const [k, v] of Object.entries({ ai: true, direct: false, quick: true, lang: 'es-ES' })) if (kv[k] === undefined) kv[k] = v;
$('ai').checked = kv.ai; $('smart').checked = !!kv.smart && aiReady(); micUi(); draft();
for (const r of recs()) if (r.trash && Date.now() - r.trash > 30 * 864e5) await kill(r);
const q = new URLSearchParams(location.search);
if (VIEWS[q.get('v')]) view = q.get('v');
const shared = [q.get('title'), q.get('text'), q.get('url')].filter(Boolean); // compartido desde otra app
if (shared.length) { $('txt').value = [$('txt').value, ...new Set(shared)].filter(Boolean).join('\n'); draft($('txt').value); }
if (location.search && !PREVIEW) history.replaceState(null, '', location.pathname);
render(); grow(); setInterval(nag, 20000); nag(); checkNano(); sync(); resumeAi(); await rescue();
if (q.get('a') === 'dictar') dictate();
if (!PREVIEW) { navigator.storage?.persist?.().catch(() => {}); const had = navigator.serviceWorker?.controller; navigator.serviceWorker?.addEventListener('controllerchange', () => had && toast('Hay una versión nueva', 'Actualizar', () => location.reload())); navigator.serviceWorker?.register('sw.js').catch(e => console.warn(e)); }
