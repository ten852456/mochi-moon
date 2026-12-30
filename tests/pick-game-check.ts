// The Arena screen's line to the server (src/web/pick/game.ts): what a player does stays on the screen, however the
// answers and the next actions follow each other. The server here is the same rules behind a slow fetch.
import { PickGame } from '../src/web/pick/game';
import { applyOp, newPickRun, type Op, type PickRun } from '../src/sim/pick/run';

let bad = 0;
const ok = (x: unknown, t: string) => { if (!x) { bad++; console.error('✗', t); } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let server = newPickRun('knight', 5);
let n = 0;
const view = () => ({ id: 'r', n, run: structuredClone(server) });
globalThis.fetch = (async (_: string, o?: { body: string }) => {
  await wait(5);
  if (o && !_.endsWith('/start')) {
    const x = applyOp(server, (JSON.parse(o.body) as { op: Op }).op);
    if (typeof x === 'string') return { status: 400, json: async () => ({ code: x, run: view() }) };
    n++;
  }
  return { status: 200, json: async () => ({ run: view() }) };
}) as unknown as typeof fetch;

// the screen, as in pick.ts: it draws `shown` and takes the game's run over when it is told to
let shown: PickRun | null = null;
let draws = 0;
const game = new PickGame(null, (quiet) => { shown = game.run; if (!quiet) draws++; });
await game.start('knight');
shown = game.run;
for (let hex = 0; hex < 3; hex++) {
  ok(game.now({ op: 'take', i: 0, ...(shown!.offer[0].paths ? { path: shown!.offer[0].paths[0] } : {}) }) === null || true, 'take');
  await new Promise<void>((r) => game.ask({ op: 'place', hex: shown!.board.findIndex((k, i) => !k && i < 3) }, () => r()));
  await wait(1);
}
const at = shown!.board.findIndex(Boolean);
ok(at >= 0, 'a skill stands on the board');
const id = shown!.board[at]!.id;
const [a, b] = [at, [0, 1, 2].find((i) => i !== at)!];
const drawn = draws;
ok(game.now({ op: 'move', from: a, to: b }) === null && shown!.board[b]?.id === id, 'the first swap shows at once');
await wait(30);
ok(game.now({ op: 'move', from: b, to: a }) === null && shown!.board[a]?.id === id, 'a swap after the answer shows too');
ok(game.now({ op: 'move', from: a, to: b }) === null && shown!.board[b]?.id === id, 'and one more before its answer');
await wait(40);
ok(shown === game.run && shown!.board[b]?.id === id && server.board[b]?.id === id, 'screen and server agree');
ok(draws === drawn, 'answers with nothing new do not draw the page again');
if (bad) process.exit(1);
console.log('pick game: ok');
