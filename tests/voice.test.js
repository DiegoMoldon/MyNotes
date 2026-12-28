import test from 'node:test'; import a from 'node:assert/strict'; import { transcribe, textOf } from '../public/transcribe.js';
const blob = new Blob([new Uint8Array(10)], { type: 'audio/webm;codecs=opus' }), J = (o, s = 200) => new Response(JSON.stringify(o), { status: s }), ok = t => J({ candidates: [{ content: { parts: [{ text: t }] }, finishReason: 'STOP' }] }), opt = { langs: ['es-ES'], vocab: ['Lidl'] };
const run = f => { const seen = []; globalThis.fetch = async (u, o) => { seen.push([u, JSON.parse(o.body)]); return f(seen.length); }; return [transcribe('k', blob, opt, 1), seen]; };
test('petición y respuesta', async () => { const [p, s] = run(() => ok('Hola')); a.deepEqual(await p, { text: 'Hola', whole: true }); const b = s[0][1]; a.equal(b.contents[0].parts[0].inlineData.mimeType, 'audio/webm'); a.deepEqual(b.generationConfig.audioTranscriptionConfig, { mode: 'VERBATIM', languageCodes: ['es-ES'], customVocabulary: ['Lidl'] }); });
test('partes y respuesta cortada', () => { a.deepEqual(textOf({ candidates: [{ content: { parts: [{ text: 'a ' }, { audioTranscription: { text: 'b' } }] }, finishReason: 'MAX_TOKENS' }] }), { text: 'a b', whole: false }); a.equal(textOf(null).text, ''); });
test('reintenta caídas y no insiste con cupo o clave', async () => {
  let [p, s] = run(n => n < 2 ? J({}, 503) : ok('x')); a.equal((await p).text, 'x'); a.equal(s.length, 2);
  [p, s] = run(n => { if (n < 2) throw new TypeError(); return ok('y'); }); a.equal((await p).text, 'y');
  [p, s] = run(n => n < 2 ? J({}, 404) : ok('z')); a.equal((await p).text, 'z'); a.match(s[1][0], /3\.5-transcribe/);
  [p, s] = run(() => J({}, 429)); await a.rejects(p, { code: 'rate' }); a.equal(s.length, 1);
  [p] = run(() => J({ error: { message: 'API key not valid' } }, 400)); await a.rejects(p, { code: 'auth' });
  [p] = run(() => { throw new TypeError(); }); await a.rejects(p, { code: 'offline' }); [p] = run(() => ok('')); await a.rejects(p, { code: 'empty' });
});
