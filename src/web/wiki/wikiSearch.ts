// Wiki search: plain functions over the page texts (no DOM here, so tests/wiki-check.ts can run them in Node).
// One entry per section (a category's opening, then each h2 part). Thai has no spaces between words, so a match is a
// plain substring; words split by spaces must all be found in the same section.

export interface SearchDoc {
  /** category id (#gear) */
  page: string;
  /** section id inside the category ('' = the category's opening) */
  sec: string;
  title: string;
  text: string;
}
export interface SearchHit {
  doc: SearchDoc;
  score: number;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** the words of a query; a single Thai or Latin letter matches too much, so the whole query needs 2 letters */
export function terms(q: string): string[] {
  const n = norm(q);
  if (n.replace(/ /g, '').length < 2) return [];
  return [...new Set(n.split(' ').filter(Boolean))];
}

function count(hay: string, w: string) {
  let c = 0;
  for (let i = hay.indexOf(w); i >= 0; i = hay.indexOf(w, i + w.length)) c++;
  return c;
}

/** sections holding every word, the best first: a word in the title counts most, then how often the words appear */
export function search(docs: SearchDoc[], q: string, max = 30): SearchHit[] {
  const ws = terms(q);
  if (!ws.length) return [];
  const hits: SearchHit[] = [];
  docs.forEach((doc, order) => {
    const title = norm(doc.title);
    const text = norm(doc.text);
    let score = 0;
    for (const w of ws) {
      const inTitle = title.includes(w);
      const n = count(text, w);
      if (!inTitle && !n) return;
      score += (inTitle ? 20 : 0) + Math.min(n, 10);
    }
    hits.push({ doc, score: score - order / 1000 });
  });
  return hits.sort((a, b) => b.score - a.score).slice(0, max);
}

export interface Piece {
  text: string;
  hit: boolean;
}

/** a short piece of the text around the first word found, split into plain and found parts (the page escapes and marks them) */
export function snippet(text: string, ws: string[], room = 70): Piece[] {
  const flat = text.replace(/\s+/g, ' ').trim();
  const low = flat.toLowerCase();
  const at = ws.map((w) => low.indexOf(w)).filter((i) => i >= 0);
  const first = at.length ? Math.min(...at) : 0;
  const from = Math.max(0, first - room);
  const to = Math.min(flat.length, first + room * 2);
  const cut = flat.slice(from, to);
  return [...(from > 0 ? [{ text: '… ', hit: false }] : []), ...split(cut, ws), ...(to < flat.length ? [{ text: ' …', hit: false }] : [])];
}

/** a text split at every word found (case-insensitive) */
export function split(text: string, ws: string[]): Piece[] {
  const low = text.toLowerCase();
  const out: Piece[] = [];
  let i = 0;
  while (i < text.length) {
    let best = -1;
    let len = 0;
    for (const w of ws) {
      const j = low.indexOf(w, i);
      if (j >= 0 && (best < 0 || j < best || (j === best && w.length > len))) {
        best = j;
        len = w.length;
      }
    }
    if (best < 0) break;
    if (best > i) out.push({ text: text.slice(i, best), hit: false });
    out.push({ text: text.slice(best, best + len), hit: true });
    i = best + len;
  }
  if (i < text.length) out.push({ text: text.slice(i), hit: false });
  return out;
}
