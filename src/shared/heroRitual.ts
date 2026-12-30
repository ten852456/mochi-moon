// The Ritual of the Guild's town: one trained hero is given up forever, and one of their traits takes the place of the
// trait another hero has at the same star. Opens with the first 5-star hero. Rules only, shared by server and client.
import { BUSY, doing, heroAt, type Hero, type Roster } from './roster';

/** stardust for one Ritual. First number: balance comes last */
export const RITUAL_COST = 300;

/** Why trait place `i` (0, 1, 2 = stars 1, 3, 5) cannot go from `b` to `a`, or null. */
export function swapBlock(a: Hero, b: Hero, i: number): string | null {
  if (!a.tr[i] || !b.tr[i]) return 'trait not open yet';
  return a.tr.includes(b.tr[i]) ? 'hero has this trait already' : null;
}
/** they cannot take part now: in the Tower, for sale or in training (work in town and the Arena: the server looks) */
const tiedUp = (r: Pick<Roster, 'tower'>, h: Hero): string | null => { const d = doing(r, h, { arena: false, work: false }); return d && BUSY[d]; };

/** `to` gets a trait, `from` is gone. Returns why not, or null. */
export function ritual(r: Roster, to: unknown, from: unknown, i: unknown): string | null {
  const a = heroAt(r, to);
  const b = heroAt(r, from);
  if (!a || !b) return 'hero not owned';
  if (a === b || !Number.isInteger(i)) return 'bad op';
  if (!a.st || !b.st) return 'hero not trained yet';
  const no = tiedUp(r, a) ?? tiedUp(r, b) ?? swapBlock(a, b, i as number);
  if (no) return no;
  a.tr[i as number] = b.tr[i as number];
  r.heroes = r.heroes.filter((h) => h !== b);
  return null;
}
