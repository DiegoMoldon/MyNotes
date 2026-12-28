import test from 'node:test'; import a from 'node:assert/strict';
import { parseWhen, kindOf, classify, nextDue, googleUrl, ics, merge, langOf } from '../public/core.js';
const now = new Date(2026, 11, 28, 18, 0); // lunes
const w = (t, due, time = null, rep = null) => a.deepEqual(parseWhen(t, now), { due, time, rep }, t);
test('fechas', () => {
  w('Llamar al dentista mañana a las 5', '2026-12-29', '17:00');
  w('mañana por la mañana', '2026-12-29'); w('esta mañana he pensado', null);
  w('a las 9 de la mañana del jueves', '2026-12-31', '09:00');
  w('reunión pasado mañana a las cinco y media', '2026-12-30', '17:30');
  w('el 15 de enero', '2027-01-15'); w('el 31 de febrero', null); w('5/1 médico', '2027-01-05');
  w('call mom tomorrow at 7pm', '2026-12-29', '19:00'); w('dentist january 5th', '2027-01-05');
  w('en 3 días', '2026-12-31'); w('in two weeks', '2027-01-11'); w('dentro de un mes', '2027-01-28');
  w('todos los lunes a las 10', '2027-01-04', '10:00', 'w'); w('regar cada día', '2026-12-28', null, 'd');
  w('a las 8:30', '2026-12-29', '08:30'); w('a las 07:30', '2026-12-29', '07:30'); w('esta noche a las 9 de la noche', '2026-12-28', '21:00');
  w('el lunes', '2027-01-04'); w('el 3', '2027-01-03'); w('subió el 3 % este año', null);
  w('you may go', null); w('compra 2 leches', null); w('a las 6 menos cuarto', '2026-12-29', '17:45');
  w('at 12:15 pm', '2026-12-29', '12:15'); w('la semana que viene', '2027-01-04');
});
test('tipo', () => {
  for (const [t, k] of [['Comprar leche', 'tarea'], ['Idea: una app para perros', 'idea'], ['y si hacemos un podcast', 'idea'], ['El wifi del hotel es 1234', 'nota'], ['Taller de cerámica en Gràcia', 'nota'], ['tengo que llamar a Ana', 'tarea'], ['buy milk', 'tarea'], ['Reunión con Marta el jueves a las 10', 'tarea'], ['Ayer hablé con Luis', 'nota'], ['¿Llamar a Pepe?', 'tarea'], ['What if we moved?', 'idea']]) a.equal(kindOf(t), k, t);
});
test('carpetas: nuevas, existentes, por contenido y nombradas', () => {
  a.equal(classify('Comprar leche y pan', [], [], now).folderName, 'Compras');
  const F = [{ id: 'c', name: 'Compra semanal' }, { id: 'p', name: 'Perro' }];
  a.equal(classify('Comprar leche y pan', F, [], now).folder, 'c');
  a.equal(classify('Toby necesita vacuna', F, [{ folder: 'p', text: 'Pienso para Toby' }, { folder: 'p', text: 'Toby cojea' }], now).folder, 'p');
  a.equal(classify('mirar esto en la carpeta perro', F, [], now).folder, 'p');
  a.equal(classify('esto va en la carpeta motos', F, [], now).folderName, 'Motos');
  a.equal(classify('asdf qwer', F, [], now).folderName, null);
});
test('repetición', () => { a.equal(nextDue('2027-01-31', 'm', '2027-01-31'), '2027-02-28'); a.equal(nextDue('2026-12-01', 'w', '2026-12-28'), '2026-12-29'); });
test('calendario', () => {
  const it = { id: 'x', text: 'Cena; Ana, Luis\ncon ñ', due: '2026-12-31', time: '23:45', rep: 'w' };
  const s = ics(it, now); a.match(s, /DTSTART:20261231T234500\r\nDTEND:20270101T001500/); a.match(s, /SUMMARY:Cena\\; Ana\\, Luis\r\n/); a.match(s, /FREQ=WEEKLY/);
  a.match(ics({ ...it, time: null }, now), /DTEND;VALUE=DATE:20270101/); a.match(googleUrl(it), /20261231T234500%2F20270101T001500/);
});
test('mezcla', () => {
  const L = { t: 'item', id: '1', text: 'a', updated: 2, _dirty: true }, R = { t: 'item', id: '1', text: 'b', updated: 3 };
  a.equal(merge(L, R).keep, R); a.equal(merge(L, R).copy, L); a.equal(merge({ ...L, _dirty: false }, R).copy, undefined);
  a.equal(merge({ ...L, updated: 5 }, R).copy, R); a.equal(merge({ ...L, text: 'b' }, R).copy, null);
  a.equal(merge(L, { ...R, dead: true, text: '' }).copy, L);
});
test('idioma', () => { a.equal(langOf('Buy milk for the kids'), 'en'); a.equal(langOf('Comprar leche para los niños'), 'es'); });
