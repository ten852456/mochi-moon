// A fetch for web3.js Connections that never goes over a request rate, whatever the callers do at once: the public
// devnet RPC refuses (429) an IP that sends more than about 40 of one method in 10 s, for minutes at a time.
// A 429 slows every later call (the gap doubles, up to 16 times) and holds them back for a while; 100 good answers
// bring the pace back a step.
/** @param {number} perSecond */
export function pacedFetch(perSecond) {
  const gap0 = 1000 / perSecond, real = globalThis.fetch;
  let gap = gap0, next = 0, good = 0;
  const stats = { calls: 0, limited: 0 };
  /** @type {any} */
  const f = async (url, init) => {
    for (let k = 0; ; k++) {
      const now = Date.now(), at = Math.max(now, next);
      next = at + gap;
      if (at > now) await new Promise((r) => setTimeout(r, at - now));
      stats.calls++;
      const res = await real(url, init);
      if (res.status !== 429) {
        if (++good >= 100 && gap > gap0) { gap = Math.max(gap0, gap / 2); good = 0; }
        return res;
      }
      stats.limited++;
      good = 0;
      gap = Math.min(gap * 2, gap0 * 16);
      next = Math.max(next, Date.now() + Math.max(10_000, 1000 * Number(res.headers.get('retry-after') ?? 0)));
      if (k >= 8) return res;
    }
  };
  f.stats = stats;
  return f;
}
