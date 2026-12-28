// Lógica pura: sin DOM ni red, para poder probarla con Node.

export const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const pad = n => String(n).padStart(2, '0');
export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseIso = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

const DAYS = [['domingo', 'sunday'], ['lunes', 'monday'], ['martes', 'tuesday'], ['miercoles', 'wednesday'], ['jueves', 'thursday'], ['viernes', 'friday'], ['sabado', 'saturday']];
const MONTHS = [['enero', 'january'], ['febrero', 'february'], ['marzo', 'march'], ['abril', 'april'], ['mayo', 'may'], ['junio', 'june'], ['julio', 'july'], ['agosto', 'august'], ['septiembre', 'setiembre', 'september'], ['octubre', 'october'], ['noviembre', 'november'], ['diciembre', 'december']];
const NUM = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const num = s => /^\d+$/.test(s) ? +s : NUM[s];
const NW = Object.keys(NUM).sort((a, b) => b.length - a.length).join('|');
const idx = (table, w) => table.findIndex(r => r.includes(w));
const DAY_RE = DAYS.flat().join('|'), MON_RE = MONTHS.flat().join('|');

function monthDay(now, m, d, y) {
  const make = year => { const x = new Date(year, m, d); return x.getMonth() === m && x.getDate() === d ? x : null; };
  if (y) return make(y < 100 ? 2000 + y : y);
  const x = make(now.getFullYear());
  return x && x < plus(now, 0) ? make(now.getFullYear() + 1) : x;
}

// Fecha, hora y repetición en español o inglés. Devuelve solo lo que encuentra.
export function parseWhen(text, now = new Date()) {
  let s = ' ' + norm(text).replace(/\s+/g, ' ') + ' ', m, due = null, time = null, rep = null;

  const setTime = (h, min, mer) => {
    if (h > 23 || min > 59) return;
    if (/^(p|de la tarde|de la noche|in the (afternoon|evening))/.test(mer || '')) { if (h < 12) h += 12; }
    else if (/^(a|de la manana|in the morning)/.test(mer || '')) { if (h === 12) h = 0; }
    else if (h >= 1 && h <= 7) h += 12; // "a las 5" casi siempre es por la tarde
    time = `${pad(h)}:${pad(min)}`;
  };
  const MER = '(am\\b|pm\\b|a\\.m\\.?|p\\.m\\.?|de la manana|de la tarde|de la noche|in the morning|in the afternoon|in the evening)?';
  if ((m = s.match(new RegExp(`\\b(?:a las?|at)\\s+(\\d{1,2}|${NW})(?:[:.h](\\d{2}))?(?:\\s+y\\s+(media|cuarto)|\\s+(menos cuarto))?\\s*${MER}`)))) {
    let h = num(m[1]), min = +(m[2] || 0);
    if (m[3]) min = m[3] === 'media' ? 30 : 15;
    if (m[4]) { h -= 1; min = 45; if (!h) h = 12; }
    // con la hora escrita entera (07:30) no se adivina
    setTime(h, min, m[5] || (m[2] && m[1].length === 2 && h < 12 ? 'a' : ''));
    s = s.replace(m[0], ' ');
  } else if ((m = s.match(new RegExp(`\\b(\\d{1,2}):(\\d{2})\\b\\s*${MER}`)))) {
    if (m[3]) setTime(+m[1], +m[2], m[3]);
    else if (+m[1] < 24 && +m[2] < 60) time = `${pad(m[1])}:${m[2]}`;
    s = s.replace(m[0], ' ');
  } else if ((m = s.match(/\b(\d{1,2})\s*(am|pm)\b/))) { setTime(+m[1], 0, m[2]); s = s.replace(m[0], ' '); }
  s = s.replace(/\b(de|por|en) la manana\b|\besta manana\b/g, ' ');

  if (/\b(cada dia|todos los dias|every ?day|daily|a diario)\b/.test(s)) { rep = 'd'; due = now; }
  else if ((m = s.match(new RegExp(`\\b(?:cada|todos los|every)\\s+(${DAY_RE})s?\\b`)))) rep = 'w';
  else if (/\b(cada semana|todas las semanas|every week|weekly)\b/.test(s)) { rep = 'w'; due = now; }
  else if (/\b(cada mes|todos los meses|every month|monthly)\b/.test(s)) { rep = 'm'; due = now; }

  if (/\bpasado manana\b|\bday after tomorrow\b/.test(s)) due = plus(now, 2);
  else if (/\bmanana\b|\btomorrow\b/.test(s)) due = plus(now, 1);
  else if ((m = s.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/))) due = monthDay(now, m[2] - 1, +m[1], +m[3] || 0) || due;
  else if ((m = s.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:de |of )?(${MON_RE})\\b(?:\\s+(?:de |del )?(20\\d{2}))?`)))) due = monthDay(now, idx(MONTHS, m[2]), +m[1], +m[3] || 0) || due;
  else if ((m = s.match(new RegExp(`\\b(${MON_RE})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`)))) due = monthDay(now, idx(MONTHS, m[1]), +m[2], 0) || due;
  else if ((m = s.match(new RegExp(`\\b(?:en|dentro de|in)\\s+(\\d{1,3}|${NW})\\s+(dias?|days?|semanas?|weeks?|mes(?:es)?|months?)\\b`)))) {
    const n = num(m[1]);
    due = /^(d)/.test(m[2]) ? plus(now, n) : /^(s|w)/.test(m[2]) ? plus(now, 7 * n) : addMonths(now, n);
  }
  else if ((m = s.match(new RegExp(`\\b(${DAY_RE})s?\\b`)))) due = plus(now, ((idx(DAYS, m[1]) - now.getDay() + 7) % 7) || 7);
  else if (/\b(la semana que viene|la proxima semana|next week)\b/.test(s)) due = plus(now, ((1 - now.getDay() + 7) % 7) || 7);
  else if ((m = s.match(/\bel (?:dia )?(\d{1,2})\b(?! ?[\w%€$])|\bon the (\d{1,2})(?:st|nd|rd|th)\b/))) {
    const d = +(m[1] || m[2]);
    if (d >= 1 && d <= 31) for (let i = 0; i < 3 && !due; i++) {
      const x = new Date(now.getFullYear(), now.getMonth() + i, d);
      if (x.getDate() === d && x >= plus(now, 0)) due = x;
    }
  }
  else if (/\b(hoy|today|tonight|esta tarde|esta noche|this (afternoon|evening))\b/.test(s)) due = now;

  if (time && !due) due = `${pad(now.getHours())}:${pad(now.getMinutes())}` < time ? now : plus(now, 1);
  return { due: due ? iso(due) : null, time, rep };
}

function addMonths(d, n) {
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last));
}

// Próxima fecha de una tarea repetida, siempre posterior a hoy.
export function nextDue(due, rep, today = iso(new Date())) {
  const base = parseIso(due); let d = base, n = 0;
  do { n++; d = rep === 'd' ? plus(base, n) : rep === 'w' ? plus(base, 7 * n) : addMonths(base, n); } while (iso(d) <= today);
  return iso(d);
}

const NOT_VERB = new Set('ayer bar lugar hogar mujer taller alquiler placer cualquier primer tercer super par mar militar popular familiar escolar particular similar regular titular celular dolar azucar altar collar bienestar malestar porvenir auxiliar solar polar'.split(' '));
const TASK = /\b(tengo que|tenemos que|hay que|debo|deberia|no olvidar|no te olvides|que no se me olvide|recuerdame|recordar(me)?|recordatorio|acordarme|pendiente|to ?do|need to|have to|must|remember to|remind me|don'?t forget)\b/;
const TASK_EN = /^(buy|call|send|pay|book|email|write|finish|fix|clean|pick up|review|schedule|prepare|check|order|renew|submit|cancel|return|get|ask|tell|reply)\b/;
const IDEA = /\b(ideas?|se me ha ocurrido|se me ocurre|y si\b|estaria bien|molaria|podriamos|what if|it would be (cool|nice|great)|we could)\b/;

export function kindOf(text, when = parseWhen(text)) {
  const s = norm(text).trim().replace(/^[^a-z0-9]+/, '');
  if (/^(ideas?)\b/.test(s)) return 'idea';
  if (/^(nota|note)\b/.test(s)) return 'nota';
  if (TASK.test(s) || TASK_EN.test(s) || when.rep) return 'tarea';
  const first = s.split(/[^a-z]/)[0];
  if (first.length > 3 && /(ar|er|ir)(me|te|le|les|lo|la|los|las|se)?$/.test(first) && !NOT_VERB.has(first)) return 'tarea';
  if (IDEA.test(s)) return 'idea';
  if (when.due && when.time) return 'tarea';
  return 'nota';
}

// Temas de partida; las raíces de menos de 5 letras exigen palabra exacta.
const TOPICS = {
  Compras: 'comprar compra compras supermercado super mercadona tienda leche pan huevos fruta verdura pollo arroz detergente shopping groceries grocery buy milk bread eggs store pedido amazon',
  Trabajo: 'trabajo reunion cliente jefe jefa proyecto informe oficina presentacion empresa factur contrato equipo work meeting client boss report office deadline project team',
  Salud: 'salud medico medica doctor dentista farmacia pastilla medicina cita gimnasio entren analisis dolor hospital fisio health dentist pharmacy medicine workout doctor',
  Finanzas: 'finanzas dinero banco pagar pago hipoteca impuesto hacienda ahorr invert inversion presupuesto recibo euros money bank taxes budget invoice savings rent',
  Viajes: 'viajes viaje vuelo hotel maleta pasaporte aeropuerto billete vacaciones playa travel flight trip passport airport vacation holiday',
  Casa: 'casa hogar limpiar lavadora fontanero electricista cocina bano jardin muebl bombilla arreglar mudanza lavavajillas home house clean laundry kitchen garden plumber',
  Familia: 'familia mama papa madre padre hermano hermana hijo hija hijos abuela abuelo cumpleanos cole colegio family mom dad mother father brother sister birthday kids',
  Estudios: 'estudi examen curso clase apuntes universidad deberes master tema study exam course class university homework lesson',
  Recetas: 'receta recetas ingrediente horno sarten cocinar gramos cucharada recipe ingredient oven bake tablespoon',
  Tecnología: 'app aplicacion web codigo programar software ordenador movil servidor contrasena wifi code computer server laptop',
  Ocio: 'pelicula serie libro musica concierto juego restaurante cena museo netflix movie book music concert game restaurant dinner show podcast',
};
for (const k in TOPICS) TOPICS[k] = TOPICS[k].split(' ');
const STOP = new Set('para como esta este esto estos estas pero porque cuando donde sobre entre desde hasta tengo tiene hacer hace todo todos toda todas algo solo tambien cada manana lunes martes miercoles jueves viernes sabado domingo with that this from have will what when where need about tomorrow today nota idea tarea note semana'.split(' '));
const words = s => [...new Set(norm(s).match(/[a-z0-9]{2,}/g) || [])];
const hits = (stems, ws) => ws.filter(w => stems.some(st => st.length < 5 ? w === st : w.startsWith(st)));

// folders: [{id,name}], items: notas ya guardadas, de las que se aprende.
export function classify(text, folders, items, now = new Date()) {
  const when = parseWhen(text, now), kind = kindOf(text, when), ws = words(text), s = norm(text);
  const out = { kind, folder: null, folderName: null, due: null, time: null, rep: null };
  if (kind === 'tarea') Object.assign(out, when);

  const named = s.match(/\b(?:en la carpeta|carpeta|in the folder|folder)\s+(?:de |llamada |called )?([a-z0-9]+)/);
  if (named) {
    const f = folders.find(f => norm(f.name) === named[1]) || folders.find(f => norm(f.name).startsWith(named[1]));
    return Object.assign(out, f ? { folder: f.id, folderName: f.name } : { folderName: named[1][0].toUpperCase() + named[1].slice(1) });
  }

  const total = {}, per = {};
  for (const it of items) if (it.folder) for (const w of words(it.text)) if (w.length > 3 && !STOP.has(w)) {
    total[w] = (total[w] || 0) + 1;
    (per[it.folder] ||= {})[w] = (per[it.folder][w] || 0) + 1;
  }
  const score = new Map(folders.map(f => [f.id, 0]));
  for (const f of folders) {
    let n = 0;
    for (const w of ws) { const c = per[f.id]?.[w]; if (c && c / total[w] > .6) n += c > 1 ? 1.2 : .7; }
    for (const w of words(f.name)) if (w.length > 2 && ws.some(x => x === w || (w.length > 4 && x.startsWith(w.slice(0, -1))))) n += 2.5;
    score.set(f.id, n);
  }
  let fresh = null, freshN = 0;
  for (const [name, stems] of Object.entries(TOPICS)) {
    const n = hits(stems, ws).length; if (!n) continue;
    const own = folders.find(f => norm(f.name) === norm(name) || words(f.name).some(w => w.length > 3 && hits(stems, [w]).length));
    if (own) score.set(own.id, score.get(own.id) + n);
    else if (n > freshN) { fresh = name; freshN = n; }
  }
  const best = folders.map(f => [f, score.get(f.id)]).sort((a, b) => b[1] - a[1])[0];
  if (best && best[1] >= 1 && best[1] >= freshN) Object.assign(out, { folder: best[0].id, folderName: best[0].name });
  else if (fresh) out.folderName = fresh;
  return out;
}

export function langOf(text) {
  const ws = norm(text).match(/[a-z]+/g) || [], n = l => ws.filter(w => l.includes(w)).length;
  const es = n(['el', 'la', 'los', 'las', 'de', 'que', 'y', 'en', 'un', 'una', 'para', 'con', 'por', 'es', 'del', 'al', 'mi', 'se', 'hoy', 'manana', 'comprar', 'llamar']);
  const en = n(['the', 'of', 'and', 'to', 'in', 'is', 'for', 'with', 'on', 'my', 'it', 'at', 'an', 'buy', 'call', 'this', 'that', 'tomorrow', 'today', 'i']);
  return en > es ? 'en' : 'es';
}

// --- Calendario ---
const stamp = (d, t) => d.replace(/-/g, '') + (t ? 'T' + t.replace(':', '') + '00' : '');
function endOf(it) {
  if (!it.time) return stamp(iso(plus(parseIso(it.due), 1)));
  const d = parseIso(it.due); const [h, m] = it.time.split(':').map(Number); d.setHours(h, m + 30);
  return stamp(iso(d), `${pad(d.getHours())}:${pad(d.getMinutes())}`);
}
const FREQ = { d: 'DAILY', w: 'WEEKLY', m: 'MONTHLY' };
const firstLine = t => (t || '').trim().split('\n')[0].slice(0, 120);
export function googleUrl(it) {
  const q = new URLSearchParams({ action: 'TEMPLATE', text: firstLine(it.text), dates: `${stamp(it.due, it.time)}/${endOf(it)}`, details: it.text });
  if (it.rep) q.set('recur', 'RRULE:FREQ=' + FREQ[it.rep]);
  return 'https://calendar.google.com/calendar/render?' + q;
}
export function ics(it, now = new Date()) {
  const e = s => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const v = it.time ? '' : ';VALUE=DATE';
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MyNotes//ES', 'BEGIN:VEVENT', 'UID:' + it.id + '@mynotes',
    'DTSTAMP:' + now.toISOString().replace(/[-:]|\.\d+/g, ''), `DTSTART${v}:${stamp(it.due, it.time)}`, `DTEND${v}:${endOf(it)}`,
    'SUMMARY:' + e(firstLine(it.text)), 'DESCRIPTION:' + e(it.text), ...(it.rep ? ['RRULE:FREQ=' + FREQ[it.rep]] : []),
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + e(firstLine(it.text)), 'TRIGGER:' + (it.time ? '-PT10M' : 'PT9H'), 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'];
  // máximo 75 bytes por línea
  const enc = new TextEncoder();
  return L.map(l => { let o = '', n = 0; for (const c of l) { const b = enc.encode(c).length; if (n + b > 73) { o += '\r\n '; n = 1; } o += c; n += b; } return o; }).join('\r\n') + '\r\n';
}

// --- Mezcla entre dispositivos ---
// Devuelve qué guardar en local y, si dos dispositivos cambiaron el mismo texto, la versión que perdería.
export function merge(local, remote) {
  if (!local || !local._dirty) return { keep: remote, dirty: false };
  const mine = local.updated > remote.updated, win = mine ? local : remote, lose = mine ? remote : local;
  const clash = win.t === 'item' && !lose.dead && (win.dead || win.text !== lose.text);
  return { keep: win, dirty: mine, copy: clash && lose.text ? lose : null };
}
