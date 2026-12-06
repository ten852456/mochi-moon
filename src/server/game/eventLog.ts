// The event log on disk: one file per UTC day (YYYY-MM-DD.ndjson, one JSON row per line), with limits so a public
// playtest cannot grow the data folder without bound:
// - a byte budget per day, one for rows the browser sent and one for rows the server made itself. A flood of browser
//   events (anyone can POST /api/events) fills only its own budget: the server's rows of that day are still kept;
// - files older than `keepDays` are deleted. The default is 0 = keep every day: deleting live analytics is the
//   owner's decision (EVENTS_KEEP_DAYS, see site.ts);
// - past `warnBytes` in the folder the server log and the admin page say so, so nobody is surprised by a full volume.
// Rows past a budget are dropped and counted (the admin page says so). No store import: site.ts owns the folder,
// tests use a temp folder.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export interface EventRow {
  e: string;
  t: number;
  /** anonymous visitor id (random, per browser) */
  v?: string;
  /** game player id, when the event came from the game */
  p?: string;
  [k: string]: unknown;
}
export type EventSource = 'client' | 'server';
export interface EventLogOpts {
  /** bytes a day for rows the browser sent */
  clientDayBytes: number;
  /** bytes a day for rows the server made */
  serverDayBytes: number;
  /** days of files kept, today included (0 = never delete) */
  keepDays: number;
  /** the folder size from which the log and the admin page warn */
  warnBytes: number;
}
export const EVENT_LOG_DEFAULTS: EventLogOpts = { clientDayBytes: 8 * 1024 * 1024, serverDayBytes: 24 * 1024 * 1024, keepDays: 0, warnBytes: 200 * 1024 * 1024 };

export const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const FILE = /^(\d{4}-\d{2}-\d{2})\.ndjson$/;

export function createEventLog(dir: string, opts: EventLogOpts = EVENT_LOG_DEFAULTS, isClient: (e: string) => boolean = () => false, warn: (msg: string) => void = console.error) {
  /** today's file: bytes written per source, rows dropped per source */
  let cur: { day: string; bytes: Record<EventSource, number>; dropped: Record<EventSource, number> } | null = null;
  const file = (day: string) => join(dir, day + '.ndjson');

  /** bytes already in a day's file, per source (read once per day and after a restart) */
  function measure(day: string): Record<EventSource, number> {
    const bytes = { client: 0, server: 0 };
    let text = '';
    try {
      text = readFileSync(file(day), 'utf8');
    } catch {
      return bytes; // no file yet
    }
    for (const line of text.split('\n')) {
      if (!line) continue;
      let e = '';
      try {
        e = String((JSON.parse(line) as EventRow).e ?? '');
      } catch {
        /* a torn line still takes its room */
      }
      bytes[isClient(e) ? 'client' : 'server'] += Buffer.byteLength(line) + 1;
    }
    return bytes;
  }

  /** delete the files of days older than keepDays; returns the days removed */
  function prune(now: number): string[] {
    if (!(opts.keepDays > 0)) return [];
    const oldest = utcDay(now - (opts.keepDays - 1) * 864e5);
    const gone: string[] = [];
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      return gone; // no folder yet
    }
    for (const name of names) {
      const day = FILE.exec(name)?.[1];
      if (!day || day >= oldest) continue;
      try {
        unlinkSync(join(dir, name));
        gone.push(day);
      } catch (e) {
        console.error('could not remove old events', name, (e as Error).message);
      }
    }
    return gone;
  }

  /** the day files in the folder: how many, their bytes, the oldest day */
  function folder() {
    let files = 0;
    let bytes = 0;
    let oldest: string | null = null;
    try {
      for (const name of readdirSync(dir)) {
        const day = FILE.exec(name)?.[1];
        if (!day) continue;
        files++;
        bytes += statSync(join(dir, name)).size;
        if (!oldest || day < oldest) oldest = day;
      }
    } catch {
      /* no folder yet */
    }
    return { files, bytes, oldest };
  }

  function today(t: number) {
    const day = utcDay(t);
    if (cur?.day === day) return cur;
    mkdirSync(dir, { recursive: true });
    prune(t); // once per day and at the first row after a start
    cur = { day, bytes: measure(day), dropped: { client: 0, server: 0 } };
    const f = folder();
    if (f.bytes > opts.warnBytes)
      warn(`event log: ${dir} holds ${Math.round(f.bytes / 1048576)} MB in ${f.files} day files (oldest ${f.oldest})${opts.keepDays ? '' : '; no day is ever deleted (EVENTS_KEEP_DAYS is 0)'}`);
    return cur;
  }

  /** append one row; false when the day's budget for its source is used up (the row is dropped) */
  function log(row: EventRow, source: EventSource = 'server'): boolean {
    try {
      const c = today(row.t);
      const line = JSON.stringify(row) + '\n';
      const n = Buffer.byteLength(line);
      if (c.bytes[source] + n > (source === 'client' ? opts.clientDayBytes : opts.serverDayBytes)) {
        if (!c.dropped[source]) warn(`event log: today's ${source} budget is used up, further ${source} events are dropped until tomorrow (UTC)`);
        c.dropped[source]++;
        return false;
      }
      appendFileSync(file(c.day), line);
      c.bytes[source] += n;
      return true;
    } catch (e) {
      console.error('could not log event', (e as Error).message);
      return false;
    }
  }

  /** every row of the given UTC days, oldest day first */
  function read(days: string[]): EventRow[] {
    const out: EventRow[] = [];
    for (const d of days) {
      const f = file(d);
      if (!existsSync(f)) continue;
      for (const line of readFileSync(f, 'utf8').split('\n')) {
        if (!line) continue;
        try {
          out.push(JSON.parse(line) as EventRow);
        } catch {
          /* skip a torn line */
        }
      }
    }
    return out;
  }

  /** what the folder holds: files, bytes, the oldest day, and today's use of each budget */
  function usage(now: number) {
    const c = today(now);
    const f = folder();
    return {
      ...f, keepDays: opts.keepDays, warnBytes: opts.warnBytes, big: f.bytes > opts.warnBytes,
      today: { day: c.day, client: c.bytes.client, server: c.bytes.server, clientMax: opts.clientDayBytes, serverMax: opts.serverDayBytes, dropped: { ...c.dropped } },
    };
  }

  /** the days that have a file, oldest first */
  function days(): string[] {
    try {
      return readdirSync(dir).map((n) => FILE.exec(n)?.[1]).filter((d): d is string => !!d).sort();
    } catch {
      return [];
    }
  }

  return { log, read, prune, usage, days };
}
