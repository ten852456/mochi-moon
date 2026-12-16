/**
 * The faucet panel's balance check (onboarding: the player gets devnet SOL at faucet.solana.com in another tab and
 * comes back). Gentle on the RPC:
 * - one request at a time (a check while one is in flight joins it);
 * - every 30 s while the tab is visible; paused while it is hidden; once at once when it becomes visible again;
 * - "Done" checks at once, but not more than once every 5 s;
 * - a failure (429, a network error) backs off: 30 s → 60 s → 120 s → 240 s (at most 5 min), reset by a success;
 * - after 15 min without enough SOL the automatic checks stop (the Done button still checks);
 * - stops for good once the wallet holds what it needs.
 * Pure (timers and visibility come in as deps): tests/onboarding-check.ts.
 */
export type PollStatus = 'idle' | 'checking' | 'short' | 'enough' | 'error' | 'paused';
export interface PollState {
  status: PollStatus;
  /** lamports the wallet holds (last good read) */
  have: number | null;
  /** lamports it needs */
  need: number;
  /** the last failure, for the screen */
  error: string;
  /** when the next automatic check runs (ms, deps.now()); 0 = none planned */
  nextAt: number;
  /** checks sent so far */
  checks: number;
}
export interface PollDeps {
  getBalance(): Promise<number>;
  now(): number;
  setTimer(f: () => void, ms: number): unknown;
  clearTimer(t: unknown): void;
  visible(): boolean;
  /** call `f` when the page's visibility changes; returns an unsubscribe */
  onVisibility(f: () => void): () => void;
}
export const POLL = { every: 30_000, manualGap: 5_000, maxBackoff: 300_000, giveUp: 15 * 60_000 } as const;

export interface BalancePoller {
  /** check now (the Done button; `manual`: throttled to one every 5 s) */
  check(manual?: boolean): Promise<PollState>;
  /** the need changed (e.g. the player chose to make the Tower storage too) */
  setNeed(lamports: number): void;
  state(): PollState;
  stop(): void;
}

/** 429 / "too many requests": the RPC asks us to slow down */
export const rateLimited = (e: unknown) => /\b429\b|too many requests|rate.?limit/i.test(e instanceof Error ? e.message : String(e));

export function startBalancePoll(need: number, deps: PollDeps, onUpdate: (s: PollState) => void): BalancePoller {
  const st: PollState = { status: 'idle', have: null, need, error: '', nextAt: 0, checks: 0 };
  const started = deps.now();
  let timer: unknown = null;
  let inFlight: Promise<PollState> | null = null;
  let lastManual = -Infinity;
  let failures = 0;
  let stopped = false;
  const emit = () => onUpdate({ ...st });
  const clear = () => { if (timer !== null) deps.clearTimer(timer); timer = null; st.nextAt = 0; };
  const plan = () => {
    clear();
    if (stopped || st.status === 'enough') return;
    if (!deps.visible()) { emit(); return; } // paused while hidden: the visibility change plans the next one
    if (deps.now() - started >= POLL.giveUp) { st.status = 'paused'; emit(); return; }
    const wait = failures ? Math.min(POLL.maxBackoff, POLL.every * 2 ** (failures - 1)) : POLL.every;
    st.nextAt = deps.now() + wait;
    timer = deps.setTimer(() => { timer = null; void run(); }, wait);
    emit();
  };
  const run = (): Promise<PollState> => {
    if (stopped) return Promise.resolve({ ...st });
    if (inFlight) return inFlight;
    clear();
    st.status = 'checking';
    st.checks++;
    emit();
    inFlight = deps.getBalance().then(
      (have) => {
        failures = 0;
        st.have = have;
        st.error = '';
        st.status = have >= st.need ? 'enough' : 'short';
      },
      (e) => {
        failures++;
        st.status = 'error';
        st.error = rateLimited(e) ? 'rate limited' : e instanceof Error ? e.message : String(e);
      },
    ).then(() => {
      inFlight = null;
      plan();
      return { ...st };
    });
    return inFlight;
  };
  const unsub = deps.onVisibility(() => {
    if (stopped || st.status === 'enough') return;
    if (deps.visible()) void run(); // back from the faucet tab: check at once
    else { clear(); emit(); }
  });
  void run();
  return {
    check(manual = false) {
      if (manual) {
        if (deps.now() - lastManual < POLL.manualGap) return inFlight ?? Promise.resolve({ ...st });
        lastManual = deps.now();
        if (st.status === 'paused') failures = 0;
      }
      return run();
    },
    setNeed(lamports) {
      st.need = lamports;
      if (st.have !== null) st.status = st.have >= lamports ? 'enough' : st.status === 'enough' ? 'short' : st.status;
      if (st.status === 'short' && timer === null && !inFlight) plan();
      emit();
    },
    state: () => ({ ...st }),
    stop() {
      stopped = true;
      clear();
      unsub();
    },
  };
}

/** the browser's deps (a page: real timers, document visibility) */
export function browserPollDeps(getBalance: () => Promise<number>): PollDeps {
  return {
    getBalance,
    now: () => Date.now(),
    setTimer: (f, ms) => setTimeout(f, ms),
    clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
    visible: () => document.visibilityState === 'visible',
    onVisibility(f) {
      document.addEventListener('visibilitychange', f);
      return () => document.removeEventListener('visibilitychange', f);
    },
  };
}
