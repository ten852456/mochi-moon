// Client error reports: a script error or an unhandled promise rejection on the game page is sent to our own server
// (POST /api/errors) so the team sees it in /admin → Errors. Small and careful on purpose:
// - compact: the message, the top stack lines, the screen, the build version and the device class. No player id, no
//   page address (query strings are cut: a link may carry a replay id)
// - what the player typed is cut out of the text: the saved name, whatever sits in a text field at that moment, and
//   the quoted piece of input a JSON error carries
// - deduplicated: one report per message per page load
// - rate-limited: at most 8 reports per page load, and the server has its own limits
// - quiet: a failed report is dropped, and nothing here may throw
// Imported first by play/main.ts and free of game code (only the tiny tracking helpers), so it is listening before the rest of the game starts.
import { deviceKind, visitorId } from './track';

declare const __APP_VERSION__: string;
const VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';

const MAX_PER_LOAD = 8;
const STACK_LINES = 6;
/** browser noise that is not a game bug: layout observer notices, extension scripts, cross-origin "Script error." */
const IGNORE = /ResizeObserver loop|^Script error\.?$|(?:chrome|moz|safari(?:-web)?)-extension:\/\//;

const seen = new Set<string>();
let sent = 0;

/** no origin, no query string, no fragment: only the file and the position are of use */
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** not right after / right before a letter, a mark or a digit (any script): the value stands as a word of its own */
const NOT_IN_WORD_BEFORE = String.raw`(?<![\p{L}\p{M}\p{N}])`;
const NOT_IN_WORD_AFTER = String.raw`(?![\p{L}\p{M}\p{N}])`;
const clean = (s: string) => s.replace(new RegExp(escRe(location.origin), 'g'), '').replace(/(\.[a-z]{2,5}|\/[\w.-]*)[?#][^\s)'":]*/g, '$1');

function topStack(stack: unknown): string {
  if (typeof stack !== 'string') return '';
  return stack
    .split('\n')
    .map((l) => clean(l.trim()).slice(0, 200))
    .filter(Boolean)
    .slice(0, STACK_LINES)
    .join('\n');
}

/** browser keys that hold what the player typed (the name: ui.ts NAME_KEY, meta.ts SNAME_KEY) */
const TYPED_KEYS = ['arena.name', 'mochi.serverName'];
/** what the player typed, longest first: the saved name and the value of every text field on the page now */
function typedTexts(): string[] {
  const out = new Set<string>();
  const add = (v: string | null | undefined) => {
    const x = (v ?? '').trim();
    if (x) out.add(x);
  };
  try {
    for (const k of TYPED_KEYS) add(localStorage.getItem(k));
  } catch {
    /* no storage: nothing saved to cut */
  }
  for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')) if (el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'range') add(el.value);
  return [...out].sort((a, b) => b.length - a.length);
}
/** An error text without what the player typed. A JSON error quotes the text it choked on: that piece goes too. */
function redact(text: string): string {
  let s = text;
  for (const v of typedTexts()) {
    // a value of 3+ characters goes wherever it shows; a 1-2 character one (a name such as "Al") only where it stands
    // as a word of its own, or it would chew up every other word of the message
    if (v.length >= 3) s = s.split(v).join('<typed>');
    else s = s.replace(new RegExp(NOT_IN_WORD_BEFORE + escRe(v) + NOT_IN_WORD_AFTER, 'gu'), '<typed>');
  }
  if (/JSON/i.test(s)) s = s.replace(/"[^"]*"([.]{3})?|'[^']{2,}'/g, '<text>');
  return s;
}

export type ErrorKind = 'error' | 'promise' | 'load';

/** Send one report (also for code that catches an error but wants the team to know). Never throws. */
export function reportError(kind: ErrorKind, message: unknown, stack?: unknown, src = '') {
  try {
    const msg = clean(redact(String(message ?? ''))).slice(0, 300);
    const st = topStack(typeof stack === 'string' ? redact(stack) : stack);
    if (!msg || IGNORE.test(msg) || IGNORE.test(st) || IGNORE.test(src)) return;
    const key = kind + ':' + msg.replace(/\d+/g, '#');
    if (seen.has(key) || sent >= MAX_PER_LOAD) return;
    seen.add(key);
    sent++;
    const body = JSON.stringify({
      kind,
      msg,
      stack: st,
      src: clean(redact(src)).slice(0, 160),
      screen: document.body?.dataset.view ?? 'boot',
      device: deviceKind(),
      ver: VERSION,
      v: visitorId(),
    });
    void fetch('/api/errors', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
  } catch {
    /* reporting must never break the game */
  }
}

let on = false;
/** Listen for script errors, unhandled rejections and game files that fail to load. */
export function initErrorReports() {
  if (on) return;
  on = true;
  addEventListener('error', (ev) => {
    const t = ev.target as (EventTarget & { tagName?: string; src?: string; href?: string }) | null;
    // a script or style sheet of the game that did not load (capture phase: these events do not bubble)
    if (t && t !== window && (t.tagName === 'SCRIPT' || t.tagName === 'LINK')) {
      const url = String(t.src ?? t.href ?? '');
      if (url.startsWith(location.origin)) reportError('load', 'failed to load ' + clean(url), '', url);
      return;
    }
    if (!(ev instanceof ErrorEvent)) return;
    const e = ev.error as { stack?: unknown } | null | undefined;
    reportError('error', ev.message || String(ev.error ?? ''), e?.stack, ev.filename ? `${ev.filename}:${ev.lineno}:${ev.colno}` : '');
  }, true);
  addEventListener('unhandledrejection', (ev) => {
    const r = ev.reason as { message?: unknown; stack?: unknown; name?: unknown } | string | null | undefined;
    if (r && typeof r === 'object') reportError('promise', `${typeof r.name === 'string' && r.name !== 'Error' ? r.name + ': ' : ''}${String(r.message ?? r)}`, r.stack);
    else reportError('promise', String(r ?? 'unhandled rejection'));
  });
}

initErrorReports();
