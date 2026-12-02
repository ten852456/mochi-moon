// What the landing page quotes from the game, read from the code when the page is BUILT (vite.config.ts puts it in
// __SITE__). So the numbers are never stale and the visitor's browser loads none of the sim.
import { SEAL_D_WINS } from '../../shared/vault';
import { HEROES } from '../../sim/heroes';
import { MONSTERS } from '../../sim/monsters';
import { RELICS } from '../../sim/relics';
import { HERO_CHOICES, MAX_SLOTS, START_HP, WIN_TARGET } from '../../sim/run';
import { LINE_NAME, SKILLS } from '../../sim/skills';
import { TOWER_FLOORS } from '../../sim/tower';
import { HEROES_EN, LINE_EN } from '../i18n/i18n_en';

export const siteFacts = () => ({
  skills: Object.keys(SKILLS).length,
  relics: RELICS.length,
  wins: WIN_TARGET,
  hp: START_HP,
  slots: MAX_SLOTS,
  choices: HERO_CHOICES,
  sealWins: SEAL_D_WINS,
  floors: TOWER_FLOORS,
  heroes: HEROES.map((h) => ({
    id: h.id,
    name: [HEROES_EN[h.id]?.name ?? h.name, h.name],
    lineName: [LINE_EN[h.line as string] ?? (h.line as string), LINE_NAME[h.line as 'hit']],
  })),
  monsters: MONSTERS.map((m) => ({ id: m.id as string, floor: m.floors[0], name: [m.name.en, m.name.th] })),
});
export type SiteFacts = ReturnType<typeof siteFacts>;
