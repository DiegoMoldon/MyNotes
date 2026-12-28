// Editor por bloques: párrafos, títulos, listas, casillas y tablas, sin ver marcas de formato.
import { parse, serialize, cellBox, toggleAllOff } from './rich.js';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const LISTS = ['ul', 'ol', 'check'];

export function mount(root, bar, md, onChange, svg) {
  let bs, at = { b: 0, i: 0, c: 0 }, hist = [], typed = 0;
  const load = s => { bs = parse(s); if (!bs.length) bs = [{ t: 'p', x: '' }]; };
  const mark = () => { const s = JSON.stringify(bs); if (hist.at(-1) !== s) hist.push(s); if (hist.length > 100) hist.shift(); typed = 0; };
  const grow = t => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };
  const area = (b, i, c, x, label, cls = '') => `<textarea rows="1" class="${cls}" data-b="${b}" data-i="${i}" data-c="${c}" aria-label="${label}">${esc(x)}</textarea>`;
  const box = (on, b, i, c) => `<button type="button" class="ic tick ${on ? 'on' : ''}" role="checkbox" aria-checked="${!!on}" aria-label="Marcar" data-tick data-b="${b}" data-i="${i}" data-c="${c}"><span class="box">${svg('check')}</span></button>`;

  function draw(focus) {
    root.innerHTML = bs.map((b, n) => {
      if (b.t === 'p') return area(n, 0, 0, b.x, 'Texto');
      if (b.t === 'h') return area(n, 0, 0, b.x, 'Título', 'h');
      if (b.t === 'table') return `<div class="tw"><table>${b.rows.map((r, i) => `<tr>${r.map((c, j) => { const k = i ? cellBox(c) : null, tag = i ? 'td' : 'th'; return `<${tag}><div>${k ? box(k.on, n, i, j) : ''}${area(n, i, j, k ? k.x : c, `Fila ${i + 1}, columna ${j + 1}`, k?.on ? 'off' : '')}</div></${tag}>`; }).join('')}</tr>`).join('')}</table></div>
        <div class="tb"><button type="button" class="btn" data-t="row" data-b="${n}">Añadir fila</button><button type="button" class="btn" data-t="col" data-b="${n}">Añadir columna</button><button type="button" class="btn" data-t="norow" data-b="${n}">Quitar fila</button><button type="button" class="btn" data-t="nocol" data-b="${n}">Quitar columna</button></div>`;
      return `<div class="li">${b.items.map((it, i) => `<div>${b.t === 'check' ? box(it.on, n, i, 0) : `<span class="ic">${b.t === 'ol' ? i + 1 + '.' : '•'}</span>`}${area(n, i, 0, it.x, 'Elemento', it.on ? 'off' : '')}<button type="button" class="ic rm" data-rmi data-b="${n}" data-i="${i}" aria-label="Quitar elemento">${svg('x')}</button></div>`).join('')}</div>`;
    }).join('');
    root.querySelectorAll('textarea').forEach(grow);
    if (bs.length === 1 && bs[0].t === 'p') root.firstElementChild.placeholder = 'Escribe aquí';
    const any = bs.some(b => b.items?.some(i => i.on) || b.rows?.flat().some(c => cellBox(c)?.on));
    bar.querySelector('[data-off]').hidden = !any; bar.querySelector('[data-undo]').disabled = !hist.length;
    if (focus) { at = focus; const e = root.querySelector(`textarea[data-b="${at.b}"][data-i="${at.i}"][data-c="${at.c}"]`); if (e) { e.focus(); const p = focus.pos ?? e.value.length; e.setSelectionRange(p, p); } }
    paint();
  }
  const paint = () => bar.querySelectorAll('[data-to]').forEach(b => b.setAttribute('aria-pressed', root.contains(document.activeElement) && bs[at.b]?.t === b.dataset.to));
  const emit = () => onChange(serialize(bs));
  const commit = f => { draw(f); emit(); };
  const pos = e => ({ b: +e.dataset.b, i: +e.dataset.i, c: +e.dataset.c });

  root.onfocusin = e => { if (e.target.tagName === 'TEXTAREA') { at = pos(e.target); paint(); } };
  root.onbeforeinput = () => { if (Date.now() - typed > 1200) mark(); typed = Date.now(); bar.querySelector('[data-undo]').disabled = false; };
  root.oninput = e => {
    const el = e.target, p = pos(el), b = bs[p.b], v = el.value, nl = v.includes('\n');
    if (LISTS.includes(b.t)) {
      if (!nl) b.items[p.i].x = v;
      else if (!v.trim() && !b.items[p.i].x) { // Intro en un elemento vacío: salir de la lista
        const after = b.items.splice(p.i).slice(1), add = [{ t: 'p', x: '' }]; if (after.length) add.push({ t: b.t, items: after });
        const n = b.items.length ? p.b + 1 : p.b; bs.splice(n, b.items.length ? 0 : 1, ...add); return commit({ b: n, i: 0, c: 0 });
      } else { const parts = v.split('\n'); b.items.splice(p.i, 1, ...parts.map((x, k) => ({ x, on: !k && b.items[p.i].on }))); return commit({ b: p.b, i: p.i + parts.length - 1, c: 0, pos: el.selectionStart === v.length ? undefined : 0 }); }
    } else if (b.t === 'table') {
      const old = b.rows[p.i][p.c], k = p.i ? cellBox(old) : null;
      if (nl) { if (v.trim().includes('\n')) { b.rows[p.i][p.c] = (k ? `[${k.on ? 'x' : ' '}] ` : '') + v.replace(/\s*\n\s*/g, ' '); return commit(p); } if (p.i === b.rows.length - 1) b.rows.push(b.rows[0].map((_, j) => p.i && cellBox(b.rows[p.i][j]) ? '[ ] ' : '')); return commit({ ...p, i: p.i + 1 }); }
      b.rows[p.i][p.c] = (k ? `[${k.on ? 'x' : ' '}] ` : '') + v;
    } else if (b.t === 'h' && nl) { const [x, ...r] = v.split('\n'); b.x = x; bs.splice(p.b + 1, 0, { t: 'p', x: r.join('\n') }); return commit({ b: p.b + 1, i: 0, c: 0, pos: 0 }); }
    else {
      b.x = v;
      const auto = b.t === 'p' && { '- ': 'ul', '* ': 'ul', '1. ': 'ol', '[] ': 'check', '[ ] ': 'check', '# ': 'h' }[v];
      if (auto) { bs[p.b] = auto === 'h' ? { t: 'h', x: '' } : { t: auto, items: [{ x: '' }] }; return commit({ b: p.b, i: 0, c: 0 }); }
    }
    grow(el); emit();
  };
  root.onkeydown = e => {
    if (e.key !== 'Backspace' || e.target.tagName !== 'TEXTAREA' || e.target.selectionStart || e.target.selectionEnd) return;
    const p = pos(e.target), b = bs[p.b];
    if (LISTS.includes(b.t)) {
      e.preventDefault(); mark(); const x = b.items[p.i].x;
      if (p.i) { const prev = b.items[p.i - 1], n = prev.x.length; prev.x += x; b.items.splice(p.i, 1); return commit({ b: p.b, i: p.i - 1, c: 0, pos: n }); }
      b.items.shift(); bs.splice(p.b, b.items.length ? 0 : 1, { t: 'p', x }); return commit({ b: p.b, i: 0, c: 0, pos: 0 });
    }
    if (b.t === 'p' && !b.x && bs.length > 1) { e.preventDefault(); mark(); bs.splice(p.b, 1); const n = Math.max(0, p.b - 1), q = bs[n]; commit({ b: n, i: q.items ? q.items.length - 1 : q.rows ? q.rows.length - 1 : 0, c: q.rows ? q.rows[0].length - 1 : 0 }); }
  };
  root.onclick = e => {
    if (e.target === root) { if (bs.at(-1).t !== 'p') { mark(); bs.push({ t: 'p', x: '' }); } return draw({ b: bs.length - 1, i: 0, c: 0 }); }
    const el = e.target.closest('button'); if (!el) return; const D = el.dataset, p = pos(el), b = bs[p.b];
    if ('tick' in D) { mark(); if (b.t === 'check') b.items[p.i].on = !b.items[p.i].on; else { const k = cellBox(b.rows[p.i][p.c]); b.rows[p.i][p.c] = `[${k.on ? ' ' : 'x'}] ${k.x}`; } return commit(); }
    if ('rmi' in D) { mark(); b.items.splice(p.i, 1); if (!b.items.length) bs.splice(p.b, 1); if (!bs.length) bs.push({ t: 'p', x: '' }); return commit(); }
    if (D.t) {
      mark(); const here = at.b === p.b, last = b.rows.length - 1, w = b.rows[0].length, i = here ? at.i : last, c = here ? at.c : w - 1; let f;
      if (D.t === 'row') { b.rows.splice(i + 1, 0, b.rows[0].map((_, j) => b.rows.slice(1).some(r => cellBox(r[j])) ? '[ ] ' : '')); f = { b: p.b, i: i + 1, c: 0 }; }
      if (D.t === 'col') { b.rows.forEach(r => r.splice(c + 1, 0, '')); f = { b: p.b, i: 0, c: c + 1 }; }
      if (D.t === 'norow') { if (last > 1 && i) b.rows.splice(i, 1); else if (last <= 1) bs.splice(p.b, 1); else b.rows.splice(last, 1); }
      if (D.t === 'nocol') { if (w > 1) b.rows.forEach(r => r.splice(c, 1)); else bs.splice(p.b, 1); }
      if (!bs.length) bs.push({ t: 'p', x: '' }); if (!f) at = { b: 0, i: 0, c: 0 }; commit(f);
    }
  };
  bar.onpointerdown = e => { if (e.target.closest('button')) e.preventDefault(); }; // no cerrar el teclado
  bar.onclick = e => {
    const el = e.target.closest('button'); if (!el) return;
    if ('undo' in el.dataset) { const s = hist.pop(); if (s) { bs = JSON.parse(s); at = { b: 0, i: 0, c: 0 }; typed = 0; commit(); } return; }
    mark();
    if ('off' in el.dataset) { bs = toggleAllOff(bs); return commit(); }
    const to = el.dataset.to; if (!to) return; const n = Math.min(at.b, bs.length - 1), b = bs[n], lines = b.items ? b.items.map(i => i.x) : b.rows ? [''] : b.x.split('\n');
    const make = t => t === 'table' ? { t, rows: [['', ''], ['', ''], ['', '']] } : LISTS.includes(t) ? { t, items: lines.map(x => ({ x })) } : { t, x: lines.join(t === 'h' ? ' ' : '\n') };
    if (b.t === 'table' || (to === 'table' && lines.join('').trim())) { lines.length = 0; lines.push(''); bs.splice(n + 1, 0, make(to)); return commit({ b: n + 1, i: 0, c: 0 }); }
    bs[n] = make(b.t === to ? 'p' : to); commit({ b: n, i: LISTS.includes(bs[n].t) ? Math.min(at.i, bs[n].items.length - 1) : 0, c: 0 });
  };
  load(md); at.b = bs.length - 1; draw();
  return { get: () => serialize(bs), replace(s) { mark(); load(s); at = { b: 0, i: 0, c: 0 }; draw(); }, focus: () => draw({ b: bs.length - 1, i: 0, c: 0 }) };
}
