// Notas con estructura. Se guardan como Markdown en `text`, así la búsqueda, la copia
// y la sincronización no cambian. La pantalla trabaja con bloques:
// {t:'p'|'h', x} · {t:'ul'|'ol'|'check', items:[{x,on}]} · {t:'table', rows:[[celda]]} (rows[0] = cabecera)
const LI = [['check', /^\s*[-*•]\s\[( |x|X)?\](?:\s(.*))?$/], ['ul', /^\s*[-*•](?:\s(.*))?$/], ['ol', /^\s*\d{1,3}[.)]\s(.*)$/]];
const cells = l => l.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
const isSep = l => l !== undefined && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l) && l.includes('|');

export function parse(md) {
  const L = (md || '').replace(/\r\n?/g, '\n').split('\n'), out = []; let open = false;
  for (let i = 0; i < L.length; i++) {
    const l = L[i], last = out.at(-1);
    if (!l.trim()) { open = false; continue; }
    const h = l.match(/^#{1,4}\s+(.*)$/);
    if (h) { out.push({ t: 'h', x: h[1] }); open = false; continue; }
    if (l.trim().startsWith('|') && isSep(L[i + 1])) {
      const rows = [cells(l)]; i += 2;
      while (i < L.length && L[i].trim().startsWith('|')) rows.push(cells(L[i++]));
      i--; const n = Math.max(...rows.map(r => r.length));
      out.push({ t: 'table', rows: rows.map(r => [...r, ...Array(n - r.length).fill('')]) }); open = false; continue;
    }
    const k = LI.find(([, re]) => re.test(l)), m = k && l.match(k[1]);
    if (m) {
      const it = k[0] === 'check' ? { x: m[2] || '', on: /x/i.test(m[1] || '') } : { x: m[1] || '' };
      if (open && last?.t === k[0]) last.items.push(it); else out.push({ t: k[0], items: [it] });
      open = true; continue;
    }
    if (open && last?.t === 'p') last.x += '\n' + l; else out.push({ t: 'p', x: l });
    open = true;
  }
  return out;
}

const one = s => String(s ?? '').replace(/\s*\n\s*/g, ' ');
export function serialize(blocks) {
  return blocks.map(b => {
    if (b.t === 'p') return b.x.replace(/\n{2,}/g, '\n').replace(/^\n|\n$/g, '');
    if (b.t === 'h') return b.x.trim() ? '## ' + one(b.x).trim() : '';
    if (b.t === 'table') {
      const row = r => '| ' + r.map(c => one(c).replace(/\|/g, '\\|')).join(' | ') + ' |';
      return [row(b.rows[0]), '|' + b.rows[0].map(() => ' --- |').join(''), ...b.rows.slice(1).map(row)].join('\n');
    }
    return b.items.map((it, i) => (b.t === 'check' ? `- [${it.on ? 'x' : ' '}] ` : b.t === 'ol' ? `${i + 1}. ` : '- ') + one(it.x)).join('\n');
  }).filter(Boolean).join('\n\n');
}

export const cellBox = c => { const m = c.match(/^\[( |x|X)\]\s?(.*)$/s); return m && { on: m[1] !== ' ', x: m[2] }; };
const cellText = c => cellBox(c)?.x ?? c;

// Texto sin marcas: para leer en voz alta, clasificar y mandar al calendario.
export const plain = md => parse(md).map(b => b.x !== undefined ? b.x : b.items ? b.items.map(i => i.x).join('\n')
  : b.rows.slice(1).map(r => r.map((c, i) => i && b.rows[0][i] ? `${b.rows[0][i]}: ${cellText(c)}` : cellText(c)).join('. ')).join('\n')).join('\n');

// Resumen para la lista: título, unas líneas y cuántas casillas van marcadas.
export function summary(md) {
  const bs = parse(md); let done = 0, total = 0;
  for (const b of bs) {
    if (b.t === 'check') for (const i of b.items) { total++; if (i.on) done++; }
    if (b.t === 'table') for (const c of b.rows.slice(1).flat()) { const k = cellBox(c); if (k) { total++; if (k.on) done++; } }
  }
  const head = bs[0]?.t === 'h' && bs.length > 1 ? bs.shift().x : null;
  const rest = bs.map(b => b.x !== undefined ? b.x : b.items ? b.items.map(i => i.x).join(', ') : b.rows[0].map(cellText).filter(Boolean).join(' / ')).filter(Boolean).join('\n');
  return { head, rest, done, total };
}

export const toggleAllOff = bs => bs.map(b => b.t === 'check' ? { ...b, items: b.items.map(i => ({ ...i, on: false })) } : b.t === 'table' ? { ...b, rows: b.rows.map(r => r.map(c => cellBox(c) ? '[ ] ' + cellBox(c).x : c)) } : b);
