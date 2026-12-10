// Gemini REST helpers for tts.mjs and asr.mjs. The key comes from
// GEMINI_API_KEY, else from a .env in the video folder, else from the file
// named by GEMINI_ENV_FILE. It is never written anywhere.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function geminiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  for (const f of [path.join(ROOT, '.env'), process.env.GEMINI_ENV_FILE].filter(Boolean)) {
    if (!existsSync(f)) continue;
    const m = readFileSync(f, 'utf8').match(/^\s*GEMINI_API_KEY\s*=\s*"?([^"\r\n]+)"?\s*$/m);
    if (m) return m[1].trim();
  }
  throw new Error('GEMINI_API_KEY not set (env, video .env, or GEMINI_ENV_FILE)');
}

async function generate(model, body) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': geminiKey() },
      body: JSON.stringify(body),
    });
    if ([429, 500, 503].includes(r.status) && attempt < 2) {
      await new Promise((res) => setTimeout(res, 5000 * (attempt + 1)));
      continue;
    }
    if (!r.ok) throw new Error(`${model} HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return r.json();
  }
}

/** Speech for one line, as a WAV buffer. spec = "<model>/<voice>". */
export async function speak(text, spec) {
  const [model, voice] = spec.includes('/') ? spec.split('/') : ['gemini-3.8-flash-tts', spec];
  const json = await generate(model, {
    contents: [{ parts: [{ text }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
    },
  });
  const part = json.candidates[0].content.parts[0].inlineData;
  const data = Buffer.from(part.data, 'base64');
  const mime = part.mimeType ?? '';
  if (mime.includes('wav')) return data;
  // Older models return raw 16-bit mono PCM ("audio/L16;codec=pcm;rate=24000").
  const rate = Number(mime.match(/rate=(\d+)/)?.[1] ?? 24000);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

const ASR_PROMPT =
  'Transcribe this Thai narration exactly in Thai script. Then rate the voice. ' +
  'Reply as JSON: {"transcript": str, "gender": "male"|"female", "warmth": 1-10, ' +
  '"clarity": 1-10, "naturalness": 1-10, "issues": str (mispronounced words, odd tones, ' +
  'English words read badly, glitches; empty if none)}';

/** Gemini listens to a WAV file and says what it heard. */
export async function transcribe(file, model = process.env.ASR_MODEL || 'gemini-3.8-flash', prompt = ASR_PROMPT) {
  const json = await generate(model, {
    contents: [{ parts: [{ inlineData: { mimeType: 'audio/wav', data: readFileSync(file).toString('base64') } }, { text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json' },
  });
  return JSON.parse(json.candidates[0].content.parts[0].text);
}
