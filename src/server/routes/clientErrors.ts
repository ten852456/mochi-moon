// Client error reports (first public playtest): our pages (the game, the landing page, the wiki, the playtest guide,
// /admin) send a compact report when a script error or an unhandled promise rejection happens (src/web/app/errors.ts).
// A report says which page it came from. Reports with the same message are one group; /admin
// lists the groups (Errors tab). No personal data: no IP, no player id; the page cuts what the player typed out of
// the text before it sends (the saved name, text fields, the input a JSON error quotes). The random
// per-browser visitor id is only kept as a short hash, to count how many browsers hit a group.
// Kept in its own file (data/client-errors.json), apart from the game store and the contact file.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bad, type Res } from '../http/http';
import { DATA_DIR } from '../store';
import { addOverviewTotals, allow, dayOf, logEvent } from './site';

const FILE = join(DATA_DIR, 'client-errors.json');
/** groups kept (the ones seen longest ago go first) */
export const ERROR_GROUP_CAP = 300;
/** reports per IP per 10 minutes, and from everyone per hour (a broken build cannot fill the disk) */
// Allow a class or office on one Wi-Fi.
const PER_IP = 100;
const PER_HOUR = 1500;
const DAYS_KEPT = 14;
const BROWSERS_KEPT = 50;
const KINDS = ['error', 'promise', 'load'] as const;
/** the pages that report; a report without one is from the game page (the only reporter before the others had it) */
const PAGES = ['play', 'landing', 'wiki', 'playtest', 'admin', 'other'] as const;

export interface ErrorGroup {
  id: string;
  kind: (typeof KINDS)[number];
  msg: string;
  /** the newest report's top stack lines and where it was thrown */
  stack: string;
  src: string;
  n: number;
  first: number;
  last: number;
  /** reports per page (groups saved before pages reported have none) */
  pages?: Record<string, number>;
  screens: Record<string, number>;
  devices: Record<string, number>;
  vers: Record<string, number>;
  /** reports per day (the last 14 days with a report) */
  days: Record<string, number>;
  /** short hashes of the visitor ids seen (at most 50) */
  browsers: string[];
}

function load(): Record<string, ErrorGroup> {
  try {
    const d = JSON.parse(readFileSync(FILE, 'utf8')) as { groups?: Record<string, ErrorGroup> };
    return d.groups && typeof d.groups === 'object' ? d.groups : {};
  } catch {
    return {};
  }
}
const groups = new Map<string, ErrorGroup>(Object.entries(load()));

let timer: NodeJS.Timeout | null = null;
/** write the file now if a save is waiting (also called on shutdown) */
export function flushClientErrors() {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(FILE + '.tmp', JSON.stringify({ groups: Object.fromEntries(groups) }));
    renameSync(FILE + '.tmp', FILE);
  } catch (e) {
    console.error('could not save', FILE, (e as Error).message);
  }
}
function saveSoon() {
  if (timer) return;
  timer = setTimeout(flushClientErrors, 2000);
  timer.unref();
}

/**
 * Text from a browser, made safe to keep: no control characters, no page origin, no query strings or fragments (a
 * link may carry a replay id or a token), no e-mail addresses, no long ids (wallets, tokens, uuids).
 */
export function scrub(x: unknown, max: number): string {
  if (typeof x !== 'string') return '';
  return x
    .slice(0, max * 4)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .replace(/\b(?:https?|wss?|blob:https?):\/\/[^\s/)'"]+/g, '')
    .replace(/(\.[a-z]{2,5}|\/[\w.-]*)[?#][^\s)'":]*/g, '$1')
    .replace(/[^\s@<>()'"]{1,64}@[^\s@<>()'"]{1,190}\.[A-Za-z]{2,24}/g, '<email>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '<id>')
    .trim()
    .slice(0, max);
}
const word = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max).replace(/[^\w.-]/g, '') : '');

/** the group key: numbers and build hashes do not split a group ("index 3" and "index 7", play-AbC123.js and its next build) */
const keyOf = (kind: string, msg: string) =>
  createHash('sha256')
    .update(kind + '\n' + msg.replace(/-[A-Za-z0-9_-]{8,}\.(js|css)/g, '.$1').replace(/\d+/g, '#'))
    .digest('hex')
    .slice(0, 16);

const bump = (m: Record<string, number>, k: string, cap = 12) => {
  if (!k) return;
  if (Object.hasOwn(m, k)) m[k]++;
  else if (Object.keys(m).length < cap) m[k] = 1;
};

/** a request body as a bag of unknown fields (anything else: no fields) */
const fields = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' ? (x as Record<string, unknown>) : {});
const VISITOR = /^[\w-]{6,64}$/;

/** POST /api/errors {kind, msg, stack, src, page, screen, device, ver, v} */
export function handleClientError(raw: unknown, ip: string): Res {
  const body = fields(raw);
  if (!allow('err:' + ip, PER_IP, 600_000)) return bad('slow down', 429);
  const msg = scrub(body.msg, 300);
  if (!msg) return bad('no message');
  if (!allow('err:*', PER_HOUR, 3_600_000)) return bad('slow down', 429);
  const kind = KINDS.find((k) => k === body.kind) ?? 'error';
  const stack = scrub(body.stack, 1600)
    .split('\n')
    .map((l) => l.trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, 8)
    .join('\n');
  const now = Date.now();
  const id = keyOf(kind, msg);
  let g = groups.get(id);
  if (!g) {
    if (groups.size >= ERROR_GROUP_CAP) {
      // full: the group seen longest ago makes room
      let old: ErrorGroup | undefined;
      for (const x of groups.values()) if (!old || x.last < old.last) old = x;
      if (old) groups.delete(old.id);
    }
    g = { id, kind, msg, stack: '', src: '', n: 0, first: now, last: now, screens: {}, devices: {}, vers: {}, days: {}, browsers: [] };
    groups.set(id, g);
  }
  g.n++;
  g.last = now;
  g.msg = msg;
  if (stack) g.stack = stack;
  const src = scrub(body.src, 160);
  if (src) g.src = src;
  const screen = word(body.screen, 24) || '?';
  const device = body.device === 'phone' ? 'phone' : body.device === 'tablet' ? 'tablet' : 'desktop';
  const page = PAGES.find((p) => p === body.page) ?? 'play';
  g.pages ??= {};
  bump(g.pages, page);
  bump(g.screens, screen);
  bump(g.devices, device);
  bump(g.vers, word(body.ver, 24) || '?');
  const day = dayOf(now);
  g.days[day] = (g.days[day] ?? 0) + 1;
  const days = Object.keys(g.days).sort();
  for (const d of days.slice(0, Math.max(0, days.length - DAYS_KEPT))) delete g.days[d];
  if (typeof body.v === 'string' && VISITOR.test(body.v)) {
    const h = createHash('sha256').update(body.v).digest('hex').slice(0, 10);
    if (!g.browsers.includes(h) && g.browsers.length < BROWSERS_KEPT) g.browsers.push(h);
  }
  saveSoon();
  logEvent({ e: 'client_error', t: now, key: id, page, screen, device });
  return { status: 200, json: { ok: true } };
}

/** GET /api/admin/errors: the groups, the newest first */
export function adminErrors(): Res {
  const today = dayOf(Date.now());
  const rows = [...groups.values()]
    .sort((a, b) => b.last - a.last)
    .map(({ browsers, ...g }) => ({ ...g, pages: g.pages ?? {}, browsers: browsers.length, browsersCapped: browsers.length >= BROWSERS_KEPT, today: g.days[today] ?? 0 }));
  return { status: 200, json: { rows, cap: ERROR_GROUP_CAP } };
}

/** POST /api/admin/errors/clear {id} or {all: true}: a fixed error leaves the list (it comes back if it happens again) */
export function adminErrorsClear(raw: unknown): Res {
  const body = fields(raw);
  if (body.all === true) groups.clear();
  else if (typeof body.id !== 'string' || !groups.delete(body.id)) return bad('not found', 404);
  saveSoon();
  return { status: 200, json: { ok: true, left: groups.size } };
}

// the overview tiles: groups on the list, and reports today
addOverviewTotals(() => {
  const today = dayOf(Date.now());
  let n = 0;
  for (const g of groups.values()) n += g.days[today] ?? 0;
  return { errorGroups: groups.size, errorsToday: n };
});
