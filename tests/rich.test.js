import test from 'node:test'; import a from 'node:assert/strict';
import { parse, serialize, plain, summary } from '../public/rich.js'; import { fromAi, viaGroq, buildPrompt, SCHEMA } from '../public/ai.js';
const MD = '## Compra\n\nTexto\ncon dos líneas\n\n- [ ] Leche\n- [x] Pan\n\n- uno\n\n1. a\n2. b\n\n| Opción | Pros \\| más |\n| --- | --- |\n| X | [ ] hacer |\n| Y |  |';
test('ida y vuelta', () => { const p = parse(MD); a.deepEqual(p.map(b => b.t), ['h', 'p', 'p', 'check', 'ul', 'ol', 'table']); a.equal(serialize(p), MD); a.equal(p[6].rows[0][1], 'Pros | más'); });
test('los textos antiguos no se estropean', () => { for (const t of ['hola', '#etiqueta y ya', 'a | b', '-5 grados', '2026. Año nuevo', 'uno\ndos', '| suelto', '3.5 kg']) a.equal(serialize(parse(t)), t); });
test('estable tras editar', () => { for (const t of ['- \n- x', '- [ ]', '| a |\n| -- |', '* a\n* b', '# T', 'a\n\n\n\nb']) { const s = serialize(parse(t)); a.equal(serialize(parse(s)), s); } });
test('texto y resumen', () => { const s = summary(MD); a.equal(s.head, 'Compra'); a.equal(s.done, 1); a.equal(s.total, 3); a.ok(!/[\[#|]/.test(plain('## T\n\n- [x] a\n\n| b | c |\n| -- | -- |\n| 1 | 2 |'))); });
test('respuesta de la IA, también si viene rara', () => {
  const r = fromAi({ titulo: 'X o Y', tipo: 'nota', carpeta: 'Casa', bloques: [{ tipo: 'tabla', columnas: ['Opción', 'Pros', 'Contras'], filas: [['X', 'a|b'], ['Y', 'c', 'd']] }, { tipo: 'casillas', elementos: ['[x] hecho', 'no', ''] }, null, { tipo: 'raro' }] });
  const p = parse(r.text); a.equal(p[1].rows[1][1], 'a|b'); a.equal(p[1].rows[1].length, 3); a.deepEqual(p[2].items, [{ x: 'hecho', on: true }, { x: 'no', on: false }]);
  for (const bad of [null, {}, { bloques: [] }, 'x']) a.throws(() => fromAi(bad), /format/);
});
test('esquema estricto: todo obligatorio y cerrado', () => { const v = s => { if (s.type === 'object') { a.equal(s.additionalProperties, false); a.deepEqual(s.required, Object.keys(s.properties)); Object.values(s.properties).forEach(v); } if (s.items) v(s.items); }; v(SCHEMA); });
test('Groq: cambia de modelo si uno falla y distingue errores', async () => {
  const p = buildPrompt({ text: 'n', folders: [], today: '2026-12-28' }), ok = new Response(JSON.stringify({ choices: [{ message: { content: '{"bloques":[]}' } }] })), seen = [];
  globalThis.fetch = async (u, o) => { seen.push(JSON.parse(o.body).model); return seen.length < 2 ? new Response('', { status: 429 }) : ok; };
  a.deepEqual(await viaGroq('k', p), { bloques: [] }); a.equal(new Set(seen).size, 2);
  globalThis.fetch = async () => new Response('', { status: 401 }); await a.rejects(viaGroq('k', p), { code: 'auth' });
  globalThis.fetch = async () => new Response('', { status: 429 }); await a.rejects(viaGroq('k', p), { code: 'rate' });
  globalThis.fetch = async () => { throw new TypeError(); }; await a.rejects(viaGroq('k', p), { code: 'offline' });
});
test('cada línea en blanco se conserva exactamente', () => {
  const alpha = ['a', '', '## h', '- x', '- [ ] y', '| c |\n| --- |\n| d |'];
  for (let n = 0; n < 6 ** 5; n++) { const bs = []; let k = n; for (let i = 0; i < 5; i++) { bs.push(alpha[k % 6]); k = Math.floor(k / 6); }
    const doc = bs.flatMap(x => x ? parse(x) : [{ t: 'p', x: '' }]), md = serialize(doc); a.equal(serialize(parse(md)), md, JSON.stringify(bs));
    const trim = d => { d = [...d]; while (d.length && d.at(-1).t === 'p' && !d.at(-1).x) d.pop(); return JSON.stringify(d); }; a.equal(trim(parse(md)), trim(doc), JSON.stringify(md)); }
});
