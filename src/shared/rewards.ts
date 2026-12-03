// What a finished Arena run pays in stardust, before the mode's multiplier (src/sim/farm.ts stardustMult).
// Shared so the server (routes/meta.ts), the tools and the wiki page (src/web/wiki) read the same table.

/** stardust by wins (index = wins); a flawless run (10 wins, no loss) adds FLAWLESS_BONUS */
export const STARDUST_BY_WINS = [5, 10, 15, 25, 35, 50, 65, 80, 100, 120, 160];
export const FLAWLESS_BONUS = 70;
