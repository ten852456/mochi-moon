// Tiny async-PvP server: stores each player's build per day, matches by build rating (no repeat opponents in a run,
// tiered AI fallback), runs the fight, keeps fights so replays can be shared by link, and records finished runs
// for the stardust reward, profiles and leaderboards. API: docs/API.md. Storage: ./store.ts (data/db.json).
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serveStatic } from './http/static';
import { withKeyedRpc } from '../shared/chainRpc';
import { canonicalRedirect, noindex } from './http/host';
import { handleFight, handleScout, type Res } from './routes/fight';
import { handleFinish, handleLeaderboard, handleLook, handleRank, handleProfile, handleRename } from './routes/meta';
import { ROOT, closeStore, db, requestSave } from './store';
import { handleFarmGet, handleFarmOps, handleFeed, handleHatch } from './routes/farm';
import { handleRankedOffer } from './routes/ranked';
import { handleSprintStart } from './routes/sprint';
import { handlePickAct, handlePickGet, handlePickStart } from './routes/pick';
import { SHOWCASE } from './game/roster';
import { showcasePage } from './http/showcase';
import { handleHeroBoard, handleHeroMarket, handleRosterGet, handleRosterOp } from './routes/roster';
import { handleEventGet } from './routes/event';
import { handleDefenseGet, handleDefenseSeen } from './routes/defense';
import { handleDuel, handleDuelGet } from './routes/duel';
import { handleDailyClaim, handleDailyGet } from './routes/daily';
import { handleTowerClimb, handleTowerCraft, handleTowerGet } from './routes/tower';
import { handleMarketGet, handleMarketOp } from './routes/market';
import { adminV51, recordStock } from './routes/telemetry';
import { adminVaultGrant, handleVaultGet, handleVaultOps } from './routes/vault';
import { adminTestPlayer, adminTestRunVersion } from './routes/testtools';
import { adminEconomy } from './game/ledger';
import { adminSponsor, adminSponsorSwitch, handleSponsor } from './routes/sponsor';
import { adminErrors, adminErrorsClear, flushClientErrors, handleClientError } from './routes/clientErrors';
import { WIN_TARGET } from '../sim/run';
import { cleanName, isDefaultName } from './game/validate';
import {
  adminAnnounce, adminFeedback, adminFeedbackDone, adminGate, adminOverview, adminRetention, adminRuns, adminWaitlist, handleAnnounce,
  handleEvents, handleFeedback, handleWaitlist, logEvent, waitlistCsv,
} from './routes/site';

const PORT = Number(process.env.PORT ?? 8787);
/** the running game version (package.json): open tabs compare it with theirs and offer a reload */
const VERSION = String(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version ?? '0.0.0');
const DIST = join(ROOT, 'dist');

// builds saved before unique default names all say "ผู้เล่น": give them their Mochi-1234 name
for (const s of db.snapshots) if (isDefaultName(s.name)) s.name = cleanName('', s.playerId ?? s.runId);

function send(res: ServerResponse, status: number, json: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(json));
}

/** an answer the request plumbing gives itself (a handler's own errors stay 400, see the catch below) */
class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
/** a JSON body's size limit (bytes); a route may ask for less */
const BODY_MAX = 64 * 1024;
/**
 * A body over the limit is answered 413, and nothing of it is kept or parsed. What is still arriving is read and
 * thrown away for a moment: cutting a connection that still has unread data resets it, and the sender then sees a
 * network error in place of our answer. The moment is short (TOO_LARGE_DRAIN_MS or TOO_LARGE_DRAIN_BYTES, whichever
 * comes first); after it the connection is cut. A body that arrived whole within it leaves the connection usable.
 */
const TOO_LARGE_DRAIN_BYTES = 1024 * 1024;
const TOO_LARGE_DRAIN_MS = 2000;

function readBody(req: IncomingMessage, max = BODY_MAX): Promise<unknown> {
  return new Promise((ok, fail) => {
    let size = 0;
    let chunks: Buffer[] = [];
    let over = false;
    let cut: NodeJS.Timeout | undefined;
    const tooLarge = () => {
      over = true;
      chunks = [];
      fail(new HttpError(413, 'too large'));
      cut = setTimeout(() => req.socket.destroy(), TOO_LARGE_DRAIN_MS);
      cut.unref();
      req.once('close', () => clearTimeout(cut));
    };
    // the sender says how big it is: answered before any of it is read
    if (Number(req.headers['content-length']) > max) tooLarge();
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (over) {
        if (size > max + TOO_LARGE_DRAIN_BYTES) req.socket.destroy();
      } else if (size > max) tooLarge();
      else chunks.push(c);
    });
    req.on('end', () => {
      if (over) return clearTimeout(cut); // the whole body came in time: the connection stays usable
      // shutting down and the last write has started: a slow body that ends now must not change anything
      if (closed) return fail(new Error('restarting, try again in a moment'));
      try {
        ok(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (e) {
        fail(e);
      }
    });
  });
}

/**
 * The caller's IP, for rate limits only (never written to disk). Behind Railway's proxy: x-real-ip, else the LAST
 * x-forwarded-for entry (the one the proxy added; earlier entries come from the client and can be faked). If a header
 * is faked anyway, the limits that matter also have a global cap (admin tokens: site.ts).
 */
function ipOf(req: IncomingMessage): string {
  const real = String(req.headers['x-real-ip'] ?? '').trim();
  const fwd = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean).at(-1);
  return real || fwd || req.socket.remoteAddress || '?';
}

type Route = (req: IncomingMessage, q: URLSearchParams) => Res | Promise<Res>;
const routes: Record<string, Route> = {
  'POST /api/fight': async (req) => {
    const body: any = await readBody(req);
    const r = handleFight(body, ipOf(req));
    const j: any = r.status === 200 ? r.json : null;
    if (j) logEvent({ e: 'fight', t: Date.now(), p: typeof body?.playerId === 'string' ? body.playerId.slice(0, 64) : undefined, day: j.day, won: !!j.won, ai: !!j.opponent?.ai, tut: !!j.tutorial, rules: j.rules === 'sprint' ? 'sprint' : 'classic' });
    return r;
  },
  'POST /api/run/finish': async (req) => {
    const body: any = await readBody(req);
    const r = handleFinish(body);
    const j: any = r.status === 200 ? r.json : null;
    if (j && !j.already) logEvent({ e: 'run_end', t: Date.now(), p: String(body.playerId).slice(0, 64), hero: j.run?.hero, wins: j.run?.wins, won: (Number(j.run?.wins) || 0) >= (Number(j.reward?.target) || WIN_TARGET), mode: j.run?.mode === 'ranked' ? 'ranked' : 'casual', rules: j.reward?.rules === 'sprint' ? 'sprint' : 'classic', days: j.run?.day, ...(Number.isFinite(j.reward?.secs) ? { secs: j.reward.secs } : {}) });
    return r;
  },
  'POST /api/waitlist': async (req) => handleWaitlist(await readBody(req), ipOf(req)),
  'POST /api/feedback': async (req) => handleFeedback(await readBody(req), ipOf(req)),
  'POST /api/events': async (req) => handleEvents(await readBody(req), ipOf(req)),
  // a client error report is small: a bigger body is refused before it is parsed
  'POST /api/errors': async (req) => handleClientError(await readBody(req, 8 * 1024), ipOf(req)),
  'POST /api/sponsor': async (req) => handleSponsor(await readBody(req, 1024), ipOf(req)),
  'GET /api/announce': () => handleAnnounce(),
  'GET /api/scout': (_req, q) => handleScout(q),
  'GET /api/profile': (_req, q) => handleProfile(q),
  'POST /api/profile/name': async (req) => handleRename(await readBody(req), ipOf(req)),
  'GET /api/leaderboard': (_req, q) => handleLeaderboard(q),
  'GET /api/rank': (_req, q) => handleRank(q),
  'POST /api/profile/look': async (req) => handleLook(await readBody(req), ipOf(req)),
  'GET /api/farm': (_req, q) => handleFarmGet(q),
  'POST /api/farm': async (req) => handleFarmOps(await readBody(req), ipOf(req)),
  'POST /api/farm/hatch': async (req) => handleHatch(await readBody(req)),
  'GET /api/feed': () => handleFeed(),
  'GET /api/defense': (req, q) => handleDefenseGet(q, ipOf(req)),
  'POST /api/defense/seen': async (req) => {
    const body = await readBody(req);
    const { newly, ...r } = handleDefenseSeen(body, ipOf(req));
    if (newly) logEvent({ e: 'defense_seen', t: Date.now(), p: String((body as { playerId: string }).playerId).slice(0, 64), wins: newly.wins, losses: newly.losses });
    return r;
  },
  'GET /api/duel': (req, q) => handleDuelGet(q, ipOf(req)),
  'POST /api/duel': async (req) => {
    const body = await readBody(req);
    const { done, ...r } = handleDuel(body, ipOf(req));
    if (done) logEvent({ e: 'duel_done', t: Date.now(), p: String((body as { playerId: string }).playerId).slice(0, 64), won: done.won, counted: done.counted, rematch: done.rematch });
    return r;
  },
  'GET /api/daily': (req, q) => handleDailyGet(q, ipOf(req)),
  'POST /api/daily': async (req) => handleDailyClaim(await readBody(req), ipOf(req)),
  'GET /api/vault': (_req, q) => handleVaultGet(q),
  'POST /api/vault': async (req) => handleVaultOps(await readBody(req)),
  'POST /api/ranked/offer': async (req) => handleRankedOffer(await readBody(req), ipOf(req)),
  'POST /api/sprint/start': async (req) => handleSprintStart(await readBody(req), ipOf(req)),
  'GET /api/roster': (_req, q) => handleRosterGet(q),
  'GET /api/roster/board': (_req, q) => handleHeroBoard(q),
  'GET /api/roster/market': (_req, q) => handleHeroMarket(q),
  'POST /api/roster': async (req) => handleRosterOp(await readBody(req, 1024), ipOf(req)),
  'GET /api/pick': (req, q) => handlePickGet(q, ipOf(req)),
  'POST /api/pick/start': async (req) => handlePickStart(await readBody(req, 1024), ipOf(req)),
  'POST /api/pick/act': async (req) => handlePickAct(await readBody(req, 1024), ipOf(req)),
  'GET /api/tower': (req, q) => handleTowerGet(q, ipOf(req)),
  'POST /api/tower/climb': async (req) => handleTowerClimb(await readBody(req), ipOf(req)),
  'POST /api/tower/craft': async (req) => handleTowerCraft(await readBody(req), ipOf(req)),
  'GET /api/market': (req, q) => handleMarketGet(q, ipOf(req)),
  'POST /api/market': async (req) => handleMarketOp(await readBody(req), ipOf(req)),
  'GET /api/event': (req, q) => handleEventGet(q, ipOf(req)),
  'GET /api/version': () => ({ status: 200, json: { version: VERSION } }),
  'GET /api/stats': () => ({
    status: 200,
    json: { snapshots: db.snapshots.length, fights: db.fights.length, runs: db.runs.length, players: Object.keys(db.players).length },
  }),
};

/** Admin API: every route needs the ADMIN_TOKEN as a Bearer header. */
const adminRoutes: Record<string, Route> = {
  'GET /api/admin/overview': (_req, q) => adminOverview(q),
  'GET /api/admin/v51': (_req, q) => adminV51(q),
  'GET /api/admin/retention': (_req, q) => adminRetention(q),
  'GET /api/admin/feedback': () => adminFeedback(),
  'POST /api/admin/feedback/done': async (req) => adminFeedbackDone(await readBody(req)),
  'GET /api/admin/errors': () => adminErrors(),
  'POST /api/admin/errors/clear': async (req) => adminErrorsClear(await readBody(req)),
  'GET /api/admin/sponsor': () => adminSponsor(),
  'POST /api/admin/sponsor': async (req) => adminSponsorSwitch(await readBody(req)),
  'GET /api/admin/waitlist': () => adminWaitlist(),
  'GET /api/admin/runs': () => adminRuns(),
  'GET /api/admin/economy': (_req, q) => adminEconomy(q),
  'POST /api/admin/announce': async (req) => adminAnnounce(await readBody(req)),
  'POST /api/admin/vault/grant': async (req) => adminVaultGrant(await readBody(req)),
  'POST /api/admin/test-player': async (req) => adminTestPlayer(await readBody(req)),
  'POST /api/admin/test-run-version': async (req) => adminTestRunVersion(await readBody(req)),
};

/** shutting down, the last write has started: nothing more is taken (see shutdown below) */
let closed = false;
const server = createServer(async (req, res) => {
  if (closed) return send(res, 503, { error: 'restarting, try again in a moment' });
  const url = new URL(req.url ?? '/', 'http://x');
  try {
    const key = `${req.method} ${url.pathname}`;
    if (url.pathname.startsWith('/api/admin/')) {
      const denied = adminGate(req.headers.authorization, ipOf(req));
      if (denied) return send(res, denied.status, denied.json);
      if (key === 'GET /api/admin/waitlist.csv') {
        res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="mochi-waitlist.csv"', 'cache-control': 'no-store' });
        return res.end('﻿' + waitlistCsv());
      }
      const ar = adminRoutes[key];
      if (!ar) return send(res, 404, { error: 'not found' });
      const r = await ar(req, url.searchParams);
      return send(res, r.status, r.json);
    }
    const route = routes[key];
    if (route) {
      const r = await route(req, url.searchParams);
      return send(res, r.status, r.json);
    }
    const m = url.pathname.match(/^\/api\/replay\/([\w-]{1,40})$/);
    if (req.method === 'GET' && m) {
      const f = db.fights.find((x) => x.id === m[1]);
      return f ? send(res, 200, f) : send(res, 404, { error: 'replay not found' });
    }
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'not found' });
    const to = canonicalRedirect(req.method, req.headers.host, req.url ?? '/');
    if (to) {
      res.writeHead(301, { location: to, 'cache-control': 'public, max-age=3600' });
      return res.end();
    }
    // /chain.json with the keyed Solana RPC first (SOLANA_RPC, never committed: src/shared/chainRpc.ts)
    if (req.method === 'GET' && url.pathname === '/chain.json' && process.env.SOLANA_RPC) {
      const body = withKeyedRpc(await readFile(join(DIST, 'chain.json'), 'utf8'), process.env);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(body);
    }
    // the showcase opens in its town; /showcase is a new game for the next visitor
    const show = SHOWCASE && req.method === 'GET' ? showcasePage(url) : null;
    if (show) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(show);
    }
    await serveStatic(
      DIST, req, res, req.url ?? '/',
      () => send(res, 404, { error: 'not found (run `npm run build` or use `npm run dev`)' }),
      noindex(req.headers.host, url.pathname),
    );
  } catch (e) {
    send(res, e instanceof HttpError ? e.status : 400, { error: String((e as Error).message ?? e) });
  }
}).listen(PORT, () => console.log(`arena server on http://localhost:${PORT}`));
// v5.1 telemetry: the stock of every currency, once an hour (the admin v5.1 tab also writes it when opened)
setInterval(recordStock, 3_600_000).unref();

// A deploy (Railway sends SIGTERM) or Ctrl+C. Saves are throttled (store.ts), so the last changes may be in memory
// only: 1. write at once (the platform may kill the process before step 2 ends); 2. stop taking requests and let the
// open ones finish, for at most DRAIN_MS; 3. write once more and go. From step 3 on a request that still gets in, or
// whose body is still arriving, is refused, so no change is answered "done" and then lost. Every write goes through the store's one writer.
const DRAIN_MS = 5000;
let draining = false;
function shutdown() {
  if (draining) return;
  draining = true;
  const log = (e: Error) => console.error('could not save on shutdown', e.message);
  const first = requestSave().catch(log);
  const drained = new Promise<void>((done) => {
    server.close(() => done());
    server.closeIdleConnections();
    setTimeout(done, DRAIN_MS).unref();
  });
  void Promise.all([first, drained])
    .then(() => {
      // every handler changes the store in the same turn its body ended (only a roll waits: after its change, or
      // for an earlier roll's save and then it asks the store if it is closed),
      // so from here nothing new can change it: bodies that end later are refused (readBody), the rest is cut
      closed = true;
      closeStore();
      server.closeAllConnections();
      flushClientErrors(); // client error reports wait up to 2 s for their own file
      return requestSave();
    })
    .then(
      () => process.exit(0),
      (e: Error) => {
        log(e);
        process.exit(1);
      },
    );
}
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, shutdown);
