// Leftover-Thai check for the English cut: Gemini looks at contact sheets of frames (labelled with their time) and
// lists any Thai script it sees. Usage: node thai-check.mjs <folder of sheet-*.jpg>; key from GEMINI_ENV_FILE.
import { readFileSync, readdirSync } from 'node:fs';
const dir = process.argv[2] ?? 'thaicheck';
const key = (() => { const t = readFileSync(process.env.GEMINI_ENV_FILE, 'utf8').match(/^\s*GEMINI_API_KEY\s*=\s*"?([^"\r\n]+)"?\s*$/m); return t[1].trim(); })();
const files = readdirSync(dir).filter((f) => f.startsWith('sheet-')).sort();
for (const f of files) {
  const body = { contents: [{ parts: [{ inlineData: { mimeType: 'image/jpeg', data: readFileSync(`${dir}/${f}`).toString('base64') } }, { text: 'These are video frames, each labelled with its time. List every piece of Thai script (Thai alphabet) visible anywhere in any frame, with the frame time and where it is. Ignore English. Reply as JSON: {"thai": [{"t": str, "text": str, "where": str}]} with an empty list if there is none.' }] }], generationConfig: { responseMimeType: 'application/json' } };
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent', { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) });
  const j = await r.json();
  console.log(f, j.candidates?.[0]?.content?.parts?.[0]?.text?.replace(/\s+/g, ' ') ?? JSON.stringify(j).slice(0, 200));
}
