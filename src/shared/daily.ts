// Moon Gift: the daily login reward (server: routes/daily.ts; design and numbers: docs/design/daily-reward.md).
// One claim per Bangkok game day, on a 7-step track that loops; the step is the count of days CLAIMED, not the
// calendar: a missed day pauses the track, it never resets it (Genshin's check-in, Cookie Run's Gift Month).
// Shared so the server, the town card and the wiki read the same table. Everything here is town economy (wood, ore,
// crystal, stardust, a Ranked ticket): nothing enters a fight (arena equality).

export type GiftKind = 'wood' | 'ore' | 'crystal' | 'stardust' | 'ticket';
export type Gift = Partial<Record<GiftKind, number>>;

/** step 1..7 of the track; the last one is the week's chest */
export const DAILY_GIFTS: readonly Gift[] = [
  { wood: 40 },
  { ore: 30 },
  { stardust: 20 },
  { wood: 60, ore: 40 },
  { crystal: 1 },
  { stardust: 30 },
  { ticket: 1, crystal: 2, stardust: 50 },
];
export const DAILY_STEPS = DAILY_GIFTS.length;

/** the step (0-based) the next claim pays, after `claimed` claims in all */
export const giftStep = (claimed: number) => ((claimed % DAILY_STEPS) + DAILY_STEPS) % DAILY_STEPS;
/** the week of the track the next claim is in (1 = the first) */
export const giftWeek = (claimed: number) => Math.floor(Math.max(0, claimed) / DAILY_STEPS) + 1;
/** the order a gift's parts are shown in */
export const GIFT_ORDER: readonly GiftKind[] = ['ticket', 'crystal', 'stardust', 'wood', 'ore'];
