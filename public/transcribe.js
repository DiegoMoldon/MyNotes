// Voz a texto con Gemini Transcribe. El audio sale del dispositivo solo cuando la persona dicta o pulsa Transcribir.
import { b64 } from './sync.js';
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const MODELS = ['gemini-transcribe-1', 'gemini-3.5-transcribe']; // el segundo acepta la misma petición
export const MAX_BYTES = 14e6; // unos 55 minutos a la calidad con la que graba la app

export class VoiceError extends Error { constructor(code) { super(code); this.code = code; } }
export const VOICE_MSG = {
  offline: 'Sin conexión no puedo transcribir.', auth: 'Google no acepta tu clave de Gemini. Revísala en Ajustes.', rate: 'Has agotado por ahora el cupo gratuito de Gemini.',
  big: 'La grabación es demasiado larga para transcribirla de una vez.', empty: 'No he oído ninguna palabra.', fail: 'Gemini no responde ahora mismo.',
};
const wait = ms => new Promise(r => setTimeout(r, ms));
async function codeOf(r) {
  if (r.status === 401 || r.status === 403) return 'auth'; if (r.status === 429) return 'rate'; if (r.status === 413) return 'big';
  if (r.status === 400) { const t = await r.text().catch(() => ''); return /API_KEY|API key/.test(t) ? 'auth' : 'fail'; }
  return r.status === 404 ? 'gone' : r.status >= 500 ? 'busy' : 'fail';
}
export async function checkGemini(key) {
  let r; try { r = await fetch(BASE + MODELS[0], { headers: { 'x-goog-api-key': key }, referrerPolicy: 'no-referrer' }); } catch { throw new VoiceError('offline'); }
  if (!r.ok) { const c = await codeOf(r); if (c !== 'gone') throw new VoiceError(c === 'busy' ? 'fail' : c); }
}

export function textOf(j) {
  const c = j?.candidates?.[0], text = (c?.content?.parts || []).map(p => p.text ?? p.audioTranscription?.text ?? '').filter(Boolean).join(' ').replace(/[ \t]{2,}/g, ' ').trim();
  return { text, whole: !!c && (!c.finishReason || c.finishReason === 'STOP') };
}
// Devuelve {text, whole}. whole es false si Gemini cortó la respuesta antes de acabar.
export async function transcribe(key, blob, { langs, vocab = [] }, pause = 1500) {
  if (blob.size > MAX_BYTES) throw new VoiceError('big');
  const mime = blob.type.split(';')[0], mimeType = mime === 'audio/mp4' ? 'audio/m4a' : mime || 'audio/webm';
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType, data: b64(new Uint8Array(await blob.arrayBuffer())) } }] }],
    generationConfig: { audioTranscriptionConfig: { mode: 'VERBATIM', languageCodes: langs, ...(vocab.length ? { customVocabulary: vocab } : {}) } },
  });
  let last = 'fail';
  for (const model of MODELS) for (let i = 0; i < 2; i++) {
    if (i) await wait(pause);
    let r; try { r = await fetch(`${BASE}${model}:generateContent`, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(180000) }); }
    catch (e) { last = e.name === 'TimeoutError' ? 'fail' : 'offline'; if (last === 'fail') throw new VoiceError('fail'); continue; } // una caída breve de red se reintenta
    if (r.ok) { const out = textOf(await r.json().catch(() => null)); if (!out.text) throw new VoiceError(out.whole ? 'empty' : 'fail'); return out; }
    last = await codeOf(r);
    if (last === 'gone') break; if (last !== 'busy') throw new VoiceError(last);
  }
  throw new VoiceError(['gone', 'busy'].includes(last) ? 'fail' : last);
}
