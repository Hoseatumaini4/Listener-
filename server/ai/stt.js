// Speech-to-text provider interface: transcribe() -> { text }.
// Works with any OpenAI-compatible endpoint. Add another provider here.
import { providerError } from './llm.js';
import { geminiTranscribe } from './gemini.js';

const EXT = { 'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/mpeg': 'mp3', 'audio/x-m4a': 'm4a', 'audio/aac': 'm4a' };
export const audioExtension = (type) => EXT[String(type).split(';')[0].trim().toLowerCase()];

export async function transcribe(config, { audio, contentType, language, hint }, fetchImpl = fetch) {
  if (config.stt.provider === 'gemini') return geminiTranscribe(config.stt, { audio, contentType, language }, providerError, fetchImpl);
  const { baseUrl, key, model } = config.stt;
  const type = contentType.split(';')[0].trim();
  const form = new FormData();
  form.append('file', new Blob([audio], { type }), `segment.${audioExtension(type)}`);
  form.append('model', model);
  const isWhisper = /whisper/i.test(model);
  if (language && language !== 'auto') {
    // OpenAI's gpt-transcribe takes "languages[]"; Whisper-style APIs take "language".
    form.append(model.startsWith('gpt-transcribe') ? 'languages[]' : 'language', language);
  }
  if (hint) form.append('prompt', hint.slice(-600));
  if (isWhisper) form.append('response_format', 'verbose_json');

  const res = await fetchImpl(`${baseUrl}/audio/transcriptions`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(80_000),
  });
  if (!res.ok) throw await providerError(res, 'Speech recognition');
  const data = await res.json();
  let text = data.text || '';
  if (Array.isArray(data.segments)) {
    // Whisper can invent phrases during silence; drop parts it marks as unlikely speech.
    text = data.segments
      .filter((s) => !(s.no_speech_prob > 0.6 && s.avg_logprob < -0.8))
      .map((s) => s.text).join('').trim();
  }
  return { text: text.trim() };
}
