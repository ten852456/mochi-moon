// What the landing page quotes from the game, read from the code when the page is BUILT (vite.config.ts puts it in
// __SITE__). So the numbers are never stale and the visitor's browser loads none of the sim.
import { SPRINT_SEAL_MAX_LOSSES } from '../../shared/rewards';
import { SEAL_D_WINS } from '../../shared/vault';
import { HEROES } from '../../sim/heroes';
import { MONSTERS } from '../../sim/monsters';
import { RELICS } from '../../sim/relics';
import { RULES } from '../../sim/rules';
import { HERO_CHOICES, MAX_SLOTS, START_HP, WIN_TARGET } from '../../sim/run';
import { LINE_NAME, SKILLS } from '../../sim/skills';
import { TOWER_FLOORS } from '../../sim/tower';
import { DEFAULT_DAY_MIN, runMinutes } from '../features/shop/daySize';
import { HEROES_EN, LINE_EN } from '../i18n/i18n_en';

export const siteFacts = () => ({
  skills: Object.keys(SKILLS).length,
  relics: RELICS.length,
  wins: WIN_TARGET,
  hp: START_HP,
  slots: MAX_SLOTS,
  choices: HERO_CHOICES,
  sealWins: SEAL_D_WINS,
  /** a Sprint earns its Seal only when cleared with this many losses or fewer (rewards.ts) */
  sprintSealLosses: SPRINT_SEAL_MAX_LOSSES,
  floors: TOWER_FLOORS,
  // the time a visitor is promised, as the game itself says it at the hero pick (daySize.ts: the bots' average days
  // times the minutes a day takes before this browser has measured its own)
  sprintWins: RULES.sprint.winTarget,
  sprintMin: runMinutes('sprint', DEFAULT_DAY_MIN),
  classicMin: runMinutes('classic', DEFAULT_DAY_MIN),
  dayMin: DEFAULT_DAY_MIN,
  heroes: HEROES.map((h) => ({
    id: h.id,
    name: [HEROES_EN[h.id]?.name ?? h.name, h.name],
    lineName: [LINE_EN[h.line as string] ?? (h.line as string), LINE_NAME[h.line as 'hit']],
    // how the hero plays, in one line (the hero pick's own text)
    style: [HEROES_EN[h.id]?.style ?? h.style, h.style],
  })),
  monsters: MONSTERS.map((m) => ({ id: m.id as string, floor: m.floors[0], name: [m.name.en, m.name.th] })),
});
export type SiteFacts = ReturnType<typeof siteFacts>;
