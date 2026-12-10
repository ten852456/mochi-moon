// What the wiki page (/wiki) quotes from the game, read from the code when the page is BUILT (vite.config.ts puts it in
// __WIKI__). Every number on the page comes from here, so the wiki never drifts from the rules; the visitor's browser
// loads none of the sim. Texts that the game itself shows (Seal effects, Tower rules, equipment words) are taken from
// the game's own functions, once per language, so the wiki says exactly what the game says.
import { BOSS_DROPS, DROP_ODDS, GEAR_BAG, GEAR_RUNS, GIFT_FLOOR, LIGHT_COST, REPAIR_ORE, REROLL_ORE, REROLL_SURE, SCRAP_PARTS, T3_WEEK, UPGRADE } from '../../shared/gear';
import { setLangValue, type Lang } from '../../shared/i18n';
import { BADGE_SLOTS, BOOST_DAYS, BOOST_START, KING_TOP, MOON_TABLE, STEP, TIERS } from '../../shared/rank';
import { FLAWLESS_BONUS, SPRINT_SEAL_MAX_LOSSES, SPRINT_STARDUST_BY_WINS, STARDUST_BY_WINS } from '../../shared/rewards';
import * as V from '../../shared/vault';
import { CRAFT_COST, CRAFTS_PER_DAY } from '../../shared/craft';
import * as C from '../../sim/cosmetics';
import * as F from '../../sim/farm';
import { HEROES } from '../../sim/heroes';
import { MONSTERS } from '../../sim/monsters';
import { RELIC_DAYS, RELIC_OFFER, RELICS } from '../../sim/relics';
import * as R from '../../sim/run';
import { EPIC, LINE_ICON, LINE_NAME, RARE, SKILL_LIST, SKILL_ROLE, VARIANTS } from '../../sim/skills';
import { BAND_CAP, FLOOR_ATK, FLOOR_HP, KIT_MULT, V1_FLOOR_SCALE, KIT_T3_OFF, KIT_T3_ON, MOD_NAME, MODS, REST_EVERY, SEAL_D_SHARE, SEAL_MUTATION, TOWER_DAY, TOWER_FLOORS } from '../../sim/tower';
import { CHARM_FX, FAIR_TIER, FLOOR_CURVE, GEAR_BASE, LIGHT_MAX, LIGHT_STEP, SPECIAL_ODDS, SPECIAL_RANGE, SPECIAL_STEPS, ZONE_FLOORS, specialsOf } from '../../sim/towerGear';
import { T } from '../../sim/tuning';
import type { Line } from '../../sim/types';
import { LINE_EN } from '../i18n/i18n_en';
import { withLang } from '../i18n/lang';
import { SLOT_WORD, SPECIAL_WORD } from '../features/tower/gearFacts';
import { RULE_IDS, ruleFacts, sealFx, sealWhen, supplyFx } from '../features/town/itemFacts';

/** [Thai, English] */
export type Pair = [string, string];
/** run `f` once in Thai and once in English (the game's own L() texts) */
function both<T>(f: () => T): [T, T] {
  const in1 = (l: Lang) => withLang(l, () => (setLangValue(l), f()));
  const out: [T, T] = [in1('th'), in1('en')];
  setLangValue('th');
  return out;
}
/** ppm → % with one decimal */
const pc = (ppm: number) => +((ppm * 100) / 1_000_000).toFixed(1);
const pct = (x: number) => +(x * 100).toFixed(1);

const LINES: Line[] = ['hit', 'dodge', 'shield', 'heal', 'burn', 'poison', 'ice', 'wind', 'gold', 'time'];
const lineName = (l: Line): Pair => [withLang('th', () => LINE_NAME[l]), LINE_EN[l] ?? l];

export const wikiFacts = () => {
  const heroes = HEROES.map((h) => {
    const [th, en] = both(() => ({ name: h.name, style: h.style, ult: h.ult?.name ?? '' }));
    return {
      id: h.id,
      line: h.line as Line,
      name: [th.name, en.name] as Pair,
      style: [th.style, en.style] as Pair,
      ult: [th.ult, en.ult] as Pair,
      hp: pct(T[`hp.${h.id}` as keyof typeof T] - 1),
      starter: F.STARTERS.includes(h.id),
    };
  });

  const skills = {
    total: SKILL_LIST.length,
    unique: SKILL_LIST.filter((s) => s.hero).length,
    perLine: LINES.map((l) => ({ line: l, n: SKILL_LIST.filter((s) => s.line === l).length })),
    general: SKILL_LIST.filter((s) => s.line === 'none').length,
    versions: SKILL_LIST.length * VARIANTS.length,
    epic: Object.values(EPIC).flat().length,
    rare: Object.values(RARE).flat().length,
    roles: Object.keys(SKILL_ROLE).length,
  };

  const seals = LINES.map((l) => {
    const [th, en] = both(() => ({ fx: sealFx({ line: l, grade: 'C', roll: 7, timing: 'early' }), fxD: sealFx({ line: l, grade: 'D', roll: 7, timing: 'early' }), when: sealWhen(l) }));
    return { line: l, fx: [th.fx, en.fx] as Pair, fxD: [th.fxD, en.fxD] as Pair, when: [th.when, en.when] as Pair, overtime: V.overtimeHours({ grade: 'C', roll: 7 }) };
  });

  const rules = RULE_IDS.map((id) => {
    const [th, en] = both(() => ruleFacts(id, REST_EVERY));
    return { id, name: [th.name, en.name] as Pair, does: th.does.map((d, i) => [d, en.does[i] ?? d] as Pair) };
  });

  const specials = (['weapon', 'armour'] as const).flatMap((slot) =>
    specialsOf(slot).map((id) => {
      const [th, en] = both(() => SPECIAL_WORD[id]());
      return { id, slot, name: [th, en] as Pair, range: ([1, 2, 3] as const).map((t) => SPECIAL_RANGE[id][t].map(pc) as [number, number]) };
    }),
  );
  const slotName = (['weapon', 'armour', 'charm'] as const).map((s) => ({ slot: s, name: both(() => SLOT_WORD[s]()) as Pair }));

  return {
    lines: LINES.map((l) => ({ id: l, icon: LINE_ICON[l], name: lineName(l) })),
    run: {
      hp: R.START_HP, wins: R.WIN_TARGET, shop: R.SHOP_SIZE, prices: R.PRICES, reroll: R.REROLL, day1Gold: R.DAY1_GOLD,
      slots: R.MAX_SLOTS, maxLv: R.MAX_LV, lv3Day: R.LV3_DAY, choices: R.HERO_CHOICES, relicDays: RELIC_DAYS,
      relicOffer: RELIC_OFFER, relics: RELICS.length, marks: R.MARKS.length, guarantee: R.GUARANTEE_RUNS,
    },
    rewards: {
      dust: STARDUST_BY_WINS, flawless: FLAWLESS_BONUS, sprintDust: SPRINT_STARDUST_BY_WINS, sprintSealLosses: SPRINT_SEAL_MAX_LOSSES, casual: F.CASUAL_STARDUST, casualFull: F.CASUAL_FULL_RUNS, ranked: F.RANKED_STARDUST,
      sealD: V.SEAL_D_WINS, sealC: V.SEAL_C_WINS, lineRankC: V.LINE_RANK_C, lineRankRuns: V.LINE_RANK_RUNS_PER_DAY,
      eggWins: F.EGG_WINS, refund: F.RANKED_REFUND_WINS, casualTicket: F.CASUAL_TICKET_WINS,
      freeRuns: F.FREE_RUNS, freeBank: F.FREE_BANK, ticketCost: F.TICKET_COST, ticketCap: F.TICKET_CRAFT_CAP, ticketHold: F.TICKET_HOLD,
    },
    heroes,
    own: { starters: F.STARTERS.length, rotation: F.ROTATION, adopt: F.ADOPT_STARDUST, adoptCrystal: F.ADOPT_CRYSTAL },
    skills,
    seals,
    seal: {
      uses: V.SEAL_USES, stash: V.STASH_MAX, dShare: pc(SEAL_D_SHARE), mutation: SEAL_MUTATION / 1_000_000, perHero: V.SEALS_PER_HERO,
      merge: { n: V.MERGE_N, crystal: V.MERGE_CRYSTAL, max: V.MERGE_MAX_ROLL }, crack: V.CRACK_ODDS, crackMin: V.CRACK_MIN,
      crackMoon: V.CRACK_MOON, crackFailMax: V.CRACK_FAIL_MAX, overtimeC7: V.OVERTIME_HOURS_C7, glowMoon: V.GLOW_MOON,
    },
    tower: {
      floors: TOWER_FLOORS, zone: ZONE_FLOORS, restEvery: REST_EVERY, day: TOWER_DAY, growth: [5, 10, 15, 20].map((n) => ({ n, hp: FLOOR_HP[n - 1], atk: FLOOR_ATK[n - 1] })),
      chainStep: { hp: pct(V1_FLOOR_SCALE.hpStep), atk: pct(V1_FLOOR_SCALE.atkStep) },
      curve: FLOOR_CURVE.map(pc), mods: MODS.map((m) => [MOD_NAME[m].th, MOD_NAME[m].en] as Pair), moonWeek: V.MOONSTONE_WEEK_CAP,
      bands: { fair: pc(BAND_CAP.fair - 1_000_000), full: pc(BAND_CAP.full - 1_000_000) },
      kit: { t1: pc(KIT_MULT[1] - 1_000_000), t2: pc(KIT_MULT[2] - 1_000_000), on: pc(KIT_T3_ON), off: pc(KIT_T3_OFF), uses: V.KIT_USES },
      craft: CRAFT_COST, craftsPerDay: CRAFTS_PER_DAY, supplyMax: V.SUPPLY_MAX,
      supplies: { ration: both(() => supplyFx('ration')) as Pair, heart: both(() => supplyFx('spareHeart')) as Pair },
      monsters: MONSTERS.map((m) => ({ id: m.id, kind: m.kind, name: [m.name.th, m.name.en] as Pair, floors: m.floors, hp: m.hp, weak: m.weak, resist: m.resist })),
      rules,
    },
    gear: {
      base: ([1, 2, 3] as const).map((t) => pc(GEAR_BASE[t])),
      bar: ([1, 2, 3] as const).map((t) => pc(CHARM_FX.bar[t])), ration: ([1, 2, 3] as const).map((t) => pc(CHARM_FX.ration[t])),
      specials, slotName, steps: SPECIAL_STEPS, odds: SPECIAL_ODDS, fairTier: FAIR_TIER,
      runs: GEAR_RUNS, bag: GEAR_BAG, repair: REPAIR_ORE, reroll: REROLL_ORE, rerollSure: REROLL_SURE, scrap: SCRAP_PARTS,
      upgrade: UPGRADE, t3Week: T3_WEEK, drop: DROP_ODDS, bossDrops: BOSS_DROPS, gift: GIFT_FLOOR,
      light: { ...LIGHT_COST, step: pc(LIGHT_STEP), max: LIGHT_MAX },
    },
    town: {
      buildings: F.BUILDING_IDS.map((b) => ({ id: b, res: F.RES_OF[b], lines: F.AFFINITY[b] })),
      rate: F.RATE, affinity: pct(F.AFFINITY_BONUS), slots: F.SLOTS, storage: F.STORAGE_H,
      /** reach[k] = what it costs to reach Lv(k+1): upgradeCost(lv) is the cost from lv to lv + 1 (Lv0 = the ruin) */
      reach: F.SLOTS.map((_, k) => F.upgradeCost(k)), capped: F.BUILDING_IDS.filter((b) => F.maxLvOf(b) <= F.TABLE_LV),
      ruin: F.RUIN_REPAIR_COST, start: F.START_RES, warehouse: F.WAREHOUSE_H, mastery: { max: F.MASTERY_MAX, step: pct(F.MASTERY_STEP) },
      levelStep: pct(F.LEVEL_STEP), stamps: F.STAMPS, stampsNew: F.STAMPS_NEW, stampReward: F.STAMP_REWARD,
    },
    eggs: {
      kinds: C.EGG_KINDS.map(String), table: C.EGG_TABLE, hours: F.INC_HOURS, machines: F.MACHINE_COST, nest: F.NEST,
      towerMax: pct(C.TOWER_DROP_MAX), pityEpic: C.PITY_EPIC, pityLegend: C.PITY_LEGEND, dupe: C.DUPE_STARDUST, wear: C.WEAR_COST,
      colours: C.COLOURS, rarityOfColour: C.COLOUR_RARITY, parts: C.PARTS.length, slots: C.COS_SLOTS.length,
    },
    rank: { table: MOON_TABLE, tiers: TIERS.map((t) => ({ id: t.id, name: [t.name.th, t.name.en] as Pair, at: t.at, steps: t.steps, color: t.color })), step: STEP, kingTop: KING_TOP, boostDays: BOOST_DAYS, boostStart: BOOST_START, badges: BADGE_SLOTS },
  };
};
export type WikiFacts = ReturnType<typeof wikiFacts>;
