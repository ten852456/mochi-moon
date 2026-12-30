/**
 * The pick screen's line to the rules. The server holds the run (src/server/routes/pick.ts): the screen says what the
 * player did and shows what comes back. What needs no roll (picking a card up, putting it down, moving a skill) also
 * happens here at once, by the same rules, so it feels instant.
 * With ?seed= in the address the whole run is played in the browser instead: for tests, nothing is sent.
 */
import { applyOp, fight, newPickRun, type Err, type FightInfo, type Op, type PickRun, type Placed } from '../../sim/pick/run';
import { playerId } from '../features/records/meta';

/** the name the player typed in the game (ui.ts NAME_KEY); none = the server's default */
const playerName = () => {
  try {
    return localStorage.getItem('arena.name') ?? '';
  } catch {
    return '';
  }
};
/** `paid`: the run ended with this fight, and what the town got for it (the Guild's town) */
export type FightResult = FightInfo & { name?: string; ai?: boolean; paid?: { stardust: number; eggs: number } };
export type Answer = { err: Err | 'net' | 'step'; gone?: Placed; fight?: FightResult };
interface View { id: string; n: number; run: PickRun }
interface Json { run?: View | null; gone?: Placed; fight?: FightResult; code?: string }

export class PickGame {
  run: PickRun | null = null;
  /** waiting for the server: the screen takes no other action */
  waiting = false;
  private at = { id: '', n: 0 };
  /** requests go one after the other; each one names the state it belongs to */
  private line: Promise<unknown> = Promise.resolve();
  private open = 0;
  /** `changed`: `run` is another object now. `quiet`: with nothing new in it, the screen already shows what it says */
  constructor(private seed: number | null, private changed: (quiet: boolean) => void) {}

  private async call(path: string, body?: object): Promise<{ status: number; json: Json }> {
    try {
      const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(12_000) } : { signal: AbortSignal.timeout(12_000) });
      return { status: r.status, json: (await r.json()) as Json };
    } catch {
      return { status: 0, json: {} };
    }
  }
  private take(v: View, show: boolean) {
    this.at = { id: v.id, n: v.n };
    if (show) this.run = v.run;
  }

  /** the open run, if there is one. false = the server did not answer (or has this mode off) */
  async resume(): Promise<boolean> {
    if (this.seed !== null) return true;
    const { status, json } = await this.call(`/api/pick?playerId=${encodeURIComponent(playerId())}`);
    if (status === 200 && json.run?.run.phase === 'pick') this.take(json.run, true);
    return status === 200;
  }
  /** `own`: the player's own hero ("knight#12") in the Guild's town */
  async start(hero: string, look = 0, own?: string): Promise<boolean> {
    if (this.seed !== null) {
      this.run = newPickRun(hero, this.seed);
      if (look) this.run.look = look;
      return true;
    }
    const { status, json } = await this.call('/api/pick/start', { playerId: playerId(), hero: own ?? hero, look });
    // 409 with a run: another hero is still in the Arena, so that run goes on
    if (json.run) this.take(json.run, true);
    return !!json.run;
  }

  private send(op: Op | { op: 'fight' } | { op: 'giveUp' }): Promise<Answer> {
    this.open++;
    const job = this.line.then(async (): Promise<Answer> => {
      const { status, json } = await this.call('/api/pick/act', { playerId: playerId(), ...this.at, op, name: playerName() });
      this.open--;
      if (json.run) this.take(json.run, this.open === 0);
      if (status === 200) return { err: null, gone: json.gone, fight: json.fight };
      // no answer: the action may have counted or not, so ask how the run stands
      if (!json.run) await this.resume();
      return { err: status === 400 && json.code ? (json.code as Err) : json.code === 'step' ? 'step' : 'net' };
    });
    this.line = job;
    return job;
  }

  /** an action with no roll in it: done here at once, then told to the server */
  now(op: Op): Err {
    const x = applyOp(this.run!, op);
    if (typeof x === 'string') return x;
    if (this.seed === null) void this.send(op).then((a) => this.changed(!a.err));
    return null;
  }
  /** an action the server decides; `then` gets its answer */
  ask(op: Op | { op: 'fight' } | { op: 'giveUp' }, then: (a: Answer) => void) {
    if (this.seed !== null) {
      if (op.op === 'giveUp') return then({ err: 'empty' });
      const x = op.op === 'fight' ? fight(this.run!) : applyOp(this.run!, op);
      return then(typeof x === 'string' ? { err: x } : x && 'secs' in x ? { err: null, fight: x } : { err: null, gone: x ?? undefined });
    }
    if (this.waiting) return;
    this.waiting = true;
    void this.send(op).then((a) => {
      this.waiting = false;
      then(a);
      this.changed(false);
    });
  }
}
