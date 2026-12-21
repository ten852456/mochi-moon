// How the chain game's networks are doing, from what its requests saw (no requests of its own): the Solana RPC list
// (rpcFallback.ts) and the MagicBlock TEE (chain.ts teeFetch). The wallet badge shows it as a dot (chainUi.ts):
// - 'ok'
// - 'slow': the Solana RPC answers from a fallback, or a request timed out and the next RPC answered, in the last minute
// - 'down': the TEE (every game action) did not answer its last request, or every Solana RPC failed one
// Pure: no DOM, so node checks can import it.

export type NetState = 'ok' | 'slow' | 'down';
export interface NetHealth {
  state: NetState;
  /** what made it so, in English (chainUi translates) */
  why: '' | 'fallback' | 'timeout' | 'rpc-down' | 'tee-down' | 'offline';
}

/** a 'slow' note lasts this long after the last thing that caused it */
export const SLOW_FOR_MS = 60_000;

let fallbackAt = -Infinity, timeoutAt = -Infinity;
let rpcDown = false, teeDown = false, offline = false;
let clock: () => number = () => Date.now();
const fns: (() => void)[] = [];
let last = '';

/** the networks' state now */
export function netHealth(): NetHealth {
  const now = clock();
  if (offline) return { state: 'down', why: 'offline' };
  if (teeDown) return { state: 'down', why: 'tee-down' };
  if (rpcDown) return { state: 'down', why: 'rpc-down' };
  if (now - timeoutAt < SLOW_FOR_MS) return { state: 'slow', why: 'timeout' };
  if (now - fallbackAt < SLOW_FOR_MS) return { state: 'slow', why: 'fallback' };
  return { state: 'ok', why: '' };
}
/** called when the state may have changed (the badge redraws) */
export const onNetHealth = (f: () => void) => { fns.push(f); };
function changed() {
  const h = netHealth();
  const k = `${h.state}:${h.why}`;
  if (k === last) return;
  last = k;
  for (const f of fns) f();
}
/** what a request saw */
export function netNote(what: 'rpc-ok' | 'rpc-fallback' | 'rpc-timeout' | 'rpc-down' | 'tee-ok' | 'tee-down') {
  const now = clock();
  if (what === 'rpc-ok') rpcDown = false;
  else if (what === 'rpc-fallback') { fallbackAt = now; rpcDown = false; }
  else if (what === 'rpc-timeout') timeoutAt = now;
  else if (what === 'rpc-down') rpcDown = true;
  else teeDown = what === 'tee-down';
  changed();
}
/** the browser's own online / offline (chainUi listens to the window events) */
export function netOffline(off: boolean) {
  offline = off;
  changed();
}
/** the browser says it is offline (a send then fails at once with a clear message instead of timing out) */
export const isOffline = () => offline;
/** tests: a fake clock, and everything back to 'ok' */
export function netReset(now?: () => number) {
  fallbackAt = timeoutAt = -Infinity;
  rpcDown = teeDown = offline = false;
  last = '';
  if (now) clock = now;
}
/** a 'slow' state ends by time alone: the badge asks again now and then */
export const netTick = changed;
