// Editor de la nota: un único texto continuo (ProseMirror), así que seleccionar, copiar y borrar
// funcionan entre párrafos, listas y títulos como en cualquier procesador de textos.
// Cada línea es un nodo suelto: párrafo, título o elemento de lista. Las tablas van aparte.
import { parse, serialize, cellBox } from './rich.js';
import {
  EditorState, Plugin, TextSelection, Selection, EditorView, Decoration, DecorationSet, Schema, Slice, Fragment,
  baseKeymap, joinBackward, keymap, history, undo, redo, tableNodes, tableEditing, goToNextCell, isInTable, addColumnAfter, deleteRow, deleteColumn, deleteTable, selectedRect, TableMap,
} from './prosemirror.js';

const T = tableNodes({ tableGroup: 'block', cellContent: 'cp', cellAttributes: {} });
const cell = tag => ({ ...T[tag === 'th' ? 'table_header' : 'table_cell'], parseDOM: [{ tag }] }); // sin celdas combinadas
const kindOf = el => el.dataset.k || (el.closest('ol') ? 'ol' : 'ul');
const S = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*', parseDOM: [{ tag: 'li > p', skip: true }, { tag: 'p' }], toDOM: () => ['p', 0] },
    heading: { group: 'block', content: 'text*', defining: true, parseDOM: [1, 2, 3, 4, 5, 6].map(n => ({ tag: 'h' + n })), toDOM: () => ['h2', 0] },
    item: {
      group: 'block', content: 'text*', defining: true, attrs: { k: { default: 'ul' }, on: { default: false } },
      parseDOM: [{ tag: 'li', getAttrs: el => ({ k: kindOf(el), on: el.dataset.on === 'true' }) }],
      toDOM: n => ['li', { 'data-k': n.attrs.k, ...(n.attrs.k === 'check' ? { 'data-on': n.attrs.on } : {}) }, 0],
    },
    cp: { content: 'text*', attrs: { box: { default: null } }, parseDOM: [{ tag: 'p[data-box]', context: 'table_cell/|table_header/', getAttrs: el => ({ box: el.dataset.box === 'true' }) }, { tag: 'p', context: 'table_cell/|table_header/' }], toDOM: n => ['p', n.attrs.box === null ? {} : { 'data-box': n.attrs.box }, 0] },
    text: {},
    table: { ...T.table, toDOM: () => ['div', { class: 'tw' }, ['table', ['tbody', 0]]] },
    table_row: T.table_row, table_cell: cell('td'), table_header: cell('th'),
  },
});
const N = S.nodes, txt = x => x ? S.text(x) : null;

function nodesOf(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.t === 'p') out.push(N.paragraph.create(null, txt(b.x)));
    else if (b.t === 'h') out.push(N.heading.create(null, txt(b.x)));
    else if (b.t === 'table') out.push(N.table.create(null, b.rows.map((r, i) => N.table_row.create(null, r.map(c => { const k = i ? cellBox(c) : null; return N[i ? 'table_cell' : 'table_header'].create(null, N.cp.create({ box: k ? k.on : null }, txt(k ? k.x : c))); })))));
    else for (const it of b.items) out.push(N.item.create({ k: b.t, on: !!it.on }, txt(it.x)));
  }
  return out;
}
const docOf = md => { const n = nodesOf(parse(md)); if (!n.length || n.at(-1).type === N.table) n.push(N.paragraph.create()); return N.doc.create(null, n); };
const cellMd = c => { const p = c.firstChild; return (p.attrs.box === null ? '' : `[${p.attrs.box ? 'x' : ' '}] `) + p.textContent; };
function mdOf(doc) {
  const out = [];
  doc.forEach(n => {
    if (n.type === N.item) { const it = { x: n.textContent, on: n.attrs.on }; if (out.at(-1)?.t === n.attrs.k) out.at(-1).items.push(it); else out.push({ t: n.attrs.k, items: [it] }); }
    else if (n.type === N.table) { const rows = []; n.forEach(r => { const c = []; r.forEach(x => c.push(cellMd(x))); rows.push(c); }); out.push({ t: 'table', rows }); }
    else out.push({ t: n.type === N.heading ? 'h' : 'p', x: n.textContent });
  });
  return serialize(out);
}

// Lo copiado como texto: una línea por párrafo, guiones en las listas y tabuladores en las tablas.
function copyText(slice) {
  const lines = []; let ol = 0, blocks = 0; slice.content.descendants(n => { if (n.isTextblock) blocks++; });
  const walk = f => f.forEach(n => {
    if (n.type !== N.item || n.attrs.k !== 'ol') ol = 0;
    if (n.isText) lines.push(n.text);
    else if (n.type === N.table_row) { const c = []; n.forEach(x => c.push(x.textContent)); lines.push(c.join('\t')); }
    else if (n.type === N.item && blocks > 1) lines.push((n.attrs.k === 'ol' ? ++ol + '. ' : '- ') + n.textContent);
    else if (n.isTextblock) lines.push(n.textContent); else walk(n.content);
  });
  walk(slice.content); return lines.join('\n');
}
const flat = s => new Slice(Fragment.from(txt(s.replace(/\s*\n\s*/g, ' ').trim()) || []), 0, 0);

// ---------- Teclas ----------
const inCell = st => st.selection.$from.parent.type === N.cp;
function rowBelow(st, dispatch, add) {
  const { map, tableStart, table, bottom, left } = selectedRect(st);
  if (!add && bottom < map.height) { const p = tableStart + map.map[bottom * map.width + left]; dispatch(st.tr.setSelection(Selection.near(st.doc.resolve(p + 1))).scrollIntoView()); return true; }
  let pos = tableStart; for (let i = 0; i < bottom; i++) pos += table.child(i).nodeSize;
  const cells = Array.from({ length: map.width }, (_, c) => { let box = false; table.forEach((r, _o, i) => { if (i && r.maybeChild(c)?.firstChild.attrs.box !== null) box = true; }); return N.table_cell.create(null, N.cp.create({ box: box ? false : null })); });
  const tr = st.tr.insert(pos, N.table_row.create(null, cells)); dispatch(tr.setSelection(Selection.near(tr.doc.resolve(pos + 2))).scrollIntoView()); return true;
}
function enter(st, dispatch) {
  if (isInTable(st)) return inCell(st) ? rowBelow(st, dispatch) : true;
  const tr = st.tr; if (!tr.selection.empty) tr.deleteSelection();
  const { $from } = tr.selection, n = $from.parent, at = $from.before(); if (!n.isTextblock) return false;
  if (n.type === N.item && !n.content.size) tr.setNodeMarkup(at, N.paragraph);
  else if (n.type === N.item) { tr.split($from.pos, 1, [{ type: N.item, attrs: { k: n.attrs.k, on: !$from.parentOffset && n.attrs.on } }]); if (!$from.parentOffset) tr.setNodeMarkup(at, null, { k: n.attrs.k, on: false }); }
  else { const top = !$from.parentOffset; tr.split($from.pos, 1, [{ type: n.type === N.heading && top && n.content.size ? N.heading : N.paragraph }]); if (top) tr.setNodeMarkup(at, N.paragraph); }
  dispatch(tr.scrollIntoView()); return true;
}
function backspace(st, dispatch, view) {
  const { $from, empty } = st.selection; if (!empty || $from.parentOffset || !$from.parent.isTextblock) return false;
  const n = $from.parent, at = $from.before(); if (n.type === N.cp) return true;
  if (n.type !== N.paragraph) { dispatch(st.tr.setNodeMarkup(at, N.paragraph)); return true; }
  const prev = st.doc.resolve(at).nodeBefore; if (!prev) return false;
  if (prev.type === N.table) { const tr = st.tr; if (!n.content.size && at + n.nodeSize < st.doc.content.size) tr.delete(at, at + n.nodeSize); dispatch(tr.setSelection(Selection.near(tr.doc.resolve(at), -1))); return true; }
  return joinBackward(st, dispatch, view);
}
const AUTO = { '-': 'ul', '*': 'ul', '•': 'ul', '1.': 'ol', '1)': 'ol', '[]': 'check', '[ ]': 'check', '- [ ]': 'check', '#': 'h', '##': 'h' };
const toType = k => k === 'h' ? [N.heading, null] : k === 'p' ? [N.paragraph, null] : [N.item, { k, on: false }];

// La primera fila siempre es la cabecera y nunca se queda uno encerrado en una tabla final.
const tidy = new Plugin({
  appendTransaction(trs, _old, st) {
    if (!trs.some(t => t.docChanged)) return null; const tr = st.tr;
    st.doc.forEach((t, off) => { if (t.type === N.table) t.forEach((row, ro, i) => row.forEach((c, co) => { const want = i ? N.table_cell : N.table_header; if (c.type !== want) tr.setNodeMarkup(off + 1 + ro + 1 + co, want, c.attrs); })); });
    if (st.doc.lastChild.type === N.table) tr.insert(tr.doc.content.size, N.paragraph.create());
    return tr.docChanged ? tr : null;
  },
});

export function mount(root, bar, md, onChange) {
  let last = md, placed = false; // placed: la persona ya ha puesto el cursor en algún sitio
  const run = cmd => cmd(view.state, view.dispatch, view);

  // Dónde va lo que se dicta: en el cursor o, si no se ha puesto, tras lo último escrito.
  function point(doc = view.state.doc) {
    if (placed) return TextSelection.near(view.state.selection.$to, -1).$to.pos;
    let pos = null; doc.forEach((n, off) => { if (n.textContent.trim()) pos = n.type === N.table || n.type === N.heading ? { after: off + n.nodeSize } : off + 1 + n.textContent.trimEnd().length; });
    if (pos === null) return Selection.atStart(doc).from;
    if (typeof pos === 'number') return pos;
    const next = doc.nodeAt(pos.after); return next?.isTextblock ? pos.after + 1 : pos; // un título o una tabla no se continúan: va debajo
  }

  const view = new EditorView({ mount: root.appendChild(document.createElement('div')) }, {
    state: EditorState.create({ doc: docOf(md), plugins: [
      keymap({ Enter: enter, 'Shift-Enter': enter, Backspace: backspace, 'Mod-Backspace': backspace, 'Mod-z': undo, 'Mod-y': redo, 'Shift-Mod-z': redo, Tab: goToNextCell(1), 'Shift-Tab': goToNextCell(-1), 'Mod-Enter': st => { const { $from } = st.selection; if ($from.parent.attrs.k !== 'check') return false; toggle($from.before()); return true; } }),
      keymap(baseKeymap), history(), tableEditing(), tidy,
    ] }),
    attributes: st => ({ class: st.doc.childCount === 1 && st.doc.firstChild.type === N.paragraph && !st.doc.firstChild.content.size ? 'vacia' : '', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Texto de la nota', autocapitalize: 'sentences', spellcheck: 'true' }),
    // Marca del punto de inserción mientras se usa la franja de abajo
    decorations: st => { if (!placed || view?.hasFocus?.() || !st.selection.empty) return null; return DecorationSet.create(st.doc, [Decoration.widget(st.selection.to, () => { const e = document.createElement('span'); e.className = 'aqui'; return e; }, { side: 1, key: 'aqui' })]); },
    handleTextInput(v, from, to, text) {
      const $f = v.state.doc.resolve(from); if (text !== ' ' || $f.parent.type !== N.paragraph) return false;
      const k = AUTO[$f.parent.textBetween(0, $f.parentOffset)]; if (!k) return false;
      const [type, attrs] = toType(k), at = $f.before(); v.dispatch(v.state.tr.delete(at + 1, to).setNodeMarkup(at, type, attrs)); return true;
    },
    clipboardTextSerializer: copyText,
    clipboardTextParser: (t, $c) => $c.parent.type === N.cp ? flat(t) : Slice.maxOpen(Fragment.from(nodesOf(parse(t.replace(/\r\n?/g, '\n').replace(/\n$/, ''))))),
    transformPastedHTML: h => h.includes('data-pm-slice') ? h : h.replace(/<br[^>]*Apple-interchange-newline[^>]*>/g, '').replace(/<br\b[^>]*>/gi, '</p><p>'),
    transformPasted: (s, v) => { let table = false; s.content.descendants(n => { if (n.type === N.table_row) table = true; }); return isInTable(v.state) && !table ? flat(copyText(s)) : s; },
    handleDOMEvents: {
      mousedown: (_v, e) => { if (!tick(e)) return false; e.preventDefault(); return true; }, // marcar no abre el teclado
      click: (_v, e) => { const p = tick(e); if (!p) return false; e.preventDefault(); toggle(p.pos); return true; },
      focus: v => { placed = true; setTimeout(() => refresh(v), 80); return false; },
      blur: v => { setTimeout(() => refresh(v), 0); return false; },
    },
    dispatchTransaction(tr) {
      view.updateState(view.state.apply(tr)); paint();
      if (tr.docChanged) { const m = mdOf(view.state.doc); if (m !== last) { last = m; onChange(m); } }
    },
  });
  // con retraso al enfocar, para no pisar el cursor que el navegador está colocando
  const refresh = v => { if (!v.isDestroyed) v.dispatch(v.state.tr.setMeta('aqui', 1).setMeta('addToHistory', false)); };

  // La casilla se dibuja en el margen: así no hay nada raro dentro del texto que estorbe al teclado del móvil.
  function tick(e) {
    const el = e.target.closest?.('li[data-k=check],p[data-box]'); if (!el || !view.dom.contains(el)) return null;
    if (e.clientX - el.getBoundingClientRect().left > (el.tagName === 'LI' ? 36 : 26)) return null;
    return { pos: view.state.doc.resolve(view.posAtDOM(el, 0)).before() };
  }
  function toggle(pos) {
    const n = view.state.doc.nodeAt(pos); if (!n) return;
    view.dispatch(view.state.tr.setNodeMarkup(pos, null, n.type === N.cp ? { box: !n.attrs.box } : { ...n.attrs, on: !n.attrs.on }));
  }

  function paint() {
    const st = view.state, { $from } = st.selection, n = $from.parent, cur = !view.hasFocus() ? '' : isInTable(st) ? 'table' : n.type === N.heading ? 'h' : n.type === N.item ? n.attrs.k : '';
    bar.querySelectorAll('[data-to]').forEach(b => b.setAttribute('aria-pressed', b.dataset.to === cur));
    bar.querySelector('.tb').hidden = !(placed && isInTable(st));
    let any = false; st.doc.descendants(x => { if (x.attrs.on || x.attrs.box) any = true; });
    const off = bar.parentElement?.querySelector('[data-off]'); if (off) off.hidden = !any; bar.querySelector('[data-undo]').disabled = !undo(st);
  }
  function convert(k) {
    const st = view.state, tr = st.tr;
    if (!placed) { let p = point(); if (p.after) { tr.insert(p.after, N.paragraph.create()); p = p.after + 1; } tr.setSelection(TextSelection.create(tr.doc, p)); }
    const sel = tr.selection;
    if (k === 'table') {
      const top = sel.$to.before(1), n = tr.doc.nodeAt(top), empty = n.type === N.paragraph && !n.content.size, at = empty ? top : top + n.nodeSize;
      tr.replaceWith(at, empty ? top + n.nodeSize : at, nodesOf([{ t: 'table', rows: [['', ''], ['', ''], ['', '']] }]));
      tr.setSelection(Selection.near(tr.doc.resolve(at + 1)));
    } else {
      const hit = []; tr.doc.nodesBetween(sel.from, sel.to, (n, pos) => { if (n.type === N.table) return false; if (n.isTextblock) hit.push([pos, n]); });
      if (!hit.length) { const at = sel.$to.after(1), [type, attrs] = toType(k); tr.insert(at, type.create(attrs)).setSelection(TextSelection.create(tr.doc, at + 1)); }
      else { const same = hit.every(([, n]) => k === 'h' ? n.type === N.heading : n.attrs.k === k); for (const [pos] of hit) tr.setNodeMarkup(pos, ...toType(same ? 'p' : k)); }
    }
    placed = true; view.dispatch(tr.scrollIntoView()); view.focus();
  }
  function bind(el) {
    bar = el; bar.onpointerdown = e => { if (e.target.closest('button')) e.preventDefault(); }; // no cerrar el teclado
    bar.onclick = e => {
      const b = e.target.closest('button'); if (!b) return; const D = b.dataset;
      if ('undo' in D) run(undo);
      if (D.to) convert(D.to);
      if (D.t && isInTable(view.state)) {
        if (D.t === 'row') rowBelow(view.state, view.dispatch, true); if (D.t === 'col') run(addColumnAfter);
        else if (D.t !== 'row') {
          const { map, top, left, tableStart } = selectedRect(view.state), rows = D.t === 'norow';
          if (rows ? map.height <= 2 : map.width <= 1) run(deleteTable);
          else { // el cursor se queda en la celda de al lado
            run(rows ? deleteRow : deleteColumn); const m = TableMap.get(view.state.doc.nodeAt(tableStart - 1)), c = m.map[Math.min(top, m.height - 1) * m.width + Math.min(left, m.width - 1)];
            view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(tableStart + c + 1))));
          }
        }
        view.focus();
      }
    };
    paint();
  }
  bind(bar);

  return {
    root, bind, md: () => last, focused: () => view.hasFocus(), focus: () => view.focus(), destroy: () => view.destroy(),
    uncheck() {
      const tr = view.state.tr; view.state.doc.descendants((n, p) => { if (n.attrs.on) tr.setNodeMarkup(p, null, { ...n.attrs, on: false }); if (n.attrs.box) tr.setNodeMarkup(p, null, { box: false }); }); view.dispatch(tr);
    },
    set(m) { placed = false; const tr = view.state.tr; tr.replaceWith(0, tr.doc.content.size, docOf(m).content); last = m; view.updateState(view.state.apply(tr)); paint(); },
    // Escribe en el punto de inserción, dentro del mismo párrafo. Devuelve la nota resultante.
    insert(text, voice) {
      let tr = view.state.tr, pos = point();
      if (pos.after) { tr.insert(pos.after, N.paragraph.create()); pos = pos.after + 1; }
      let $p = tr.doc.resolve(pos);
      if (voice) { // si el cursor ha caído dentro de una palabra, no la parte en dos
        const a = $p.parent.textBetween(0, $p.parentOffset), z = $p.parent.textBetween($p.parentOffset, $p.parent.content.size);
        if (/[\p{L}\p{N}]$/u.test(a)) { pos += z.match(/^[\p{L}\p{N}]*/u)[0].length; $p = tr.doc.resolve(pos); }
      }
      const pre = $p.parent.textBetween(0, $p.parentOffset), post = $p.parent.textBetween($p.parentOffset, $p.parent.content.size), lines = text.split('\n');
      if (voice && (!pre.trim() || /[.!?…]\s*$/.test(pre))) lines[0] = lines[0][0].toUpperCase() + lines[0].slice(1);
      if (pre && !/[\s(¿¡«"]$/.test(pre) && !/^[\s,.;:!?)»…]/.test(lines[0])) lines[0] = ' ' + lines[0];
      if (post && !/^[\s,.;:!?)»…]/.test(post) && !/\s$/.test(lines.at(-1))) lines[lines.length - 1] += ' ';
      const cell = $p.parent.type === N.cp;
      tr.insertText(cell ? lines.join(' ') : lines[0], pos).setSelection(TextSelection.create(tr.doc, pos + (cell ? lines.join(' ') : lines[0]).length));
      placed = true; view.dispatch(tr.scrollIntoView());
      if (!cell) for (const l of lines.slice(1)) { enter(view.state, view.dispatch); if (l) view.dispatch(view.state.tr.insertText(l)); }
      return last;
    },
  };
}
