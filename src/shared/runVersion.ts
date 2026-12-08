// What happens to a run in progress when RUN_VERSION (src/sim/run.ts) moves on. The browser (the saved run in
// localStorage) and the server (its record of the run, RunTrack.rv) both read this, so they always agree.
import { RUN_VERSION } from '../sim/run';

/**
 * Older saved-run versions whose runs can simply go on in the current one: the saved shape is the same and nothing
 * the run already rolled or paid for changed. Add the old number here in the pull request that bumps RUN_VERSION
 * when that is true; leave it out when the rules changed. A run of any other version is closed: the server settles
 * it like a run the player gave up, a Ranked run that was not over gets its ticket back, and the player is told.
 */
// 14 → 15 (sim v23, run rules): the saved shape is the same plus the optional Moon Sprint mark, which no v14 run
// has, so a v14 run goes on as the Classic run it is; nothing it rolled or paid for changed.
export const RUN_CARRY: readonly number[] = [14];

/** the run version of server records made before the server wrote one down (RunTrack.rv, added at RUN_VERSION 14) */
export const RUN_VERSION_UNSTAMPED = 14;
/** RUN_VERSION 14 was made on 2026-11-25 (UTC+7): a record with no version that was last touched before is older */
const V14_SINCE = Date.UTC(2026, 10, 24, 17);

/** the run version of a server record: the one written on it, else by when it was last touched (`t`, ms) */
export const recordRunVersion = (r: { rv?: number; t: number }): number => r.rv ?? (r.t < V14_SINCE ? RUN_VERSION_UNSTAMPED - 1 : RUN_VERSION_UNSTAMPED);

/** true when a run saved at version `v` can go on in this build (the same version, or one listed in RUN_CARRY) */
export const runCarries = (v: unknown): boolean => v === RUN_VERSION || (typeof v === 'number' && RUN_CARRY.includes(v));
