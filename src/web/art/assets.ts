// Typed manifest of every generated asset under src/web/public/assets (served from <base>/assets/...).
// How each file was made and how to regenerate it: docs/ops/ASSETS.md.

const BASE = `${import.meta.env.BASE_URL}assets/`;

export const IMAGES = {
  /** 1536x1024 title / loading background (full moon, lanterns, sleeping mochi) */
  bgTitle: `${BASE}img/bg-title.webp`,
  /** 1536x1024 shop backdrop (moon night-market stall, calm centre for cards) */
  bgShop: `${BASE}img/bg-shop.webp`,
  /** "Mochi Moon" wordmark, transparent, 1024x504 */
  logo: `${BASE}img/logo.webp`,
  /** victory ribbon (empty, put the text on top), transparent, 900x574 */
  bannerVictory: `${BASE}img/banner-victory.webp`,
  /** defeat ribbon (empty, put the text on top), transparent, 900x551 */
  bannerDefeat: `${BASE}img/banner-defeat.webp`,
  /** the ribbons with their word painted in (tools/assets/bake_banners.mjs), one per language */
  bannerVictoryTh: `${BASE}img/banner-victory-th.webp`,
  bannerVictoryEn: `${BASE}img/banner-victory-en.webp`,
  bannerDefeatTh: `${BASE}img/banner-defeat-th.webp`,
  bannerDefeatEn: `${BASE}img/banner-defeat-en.webp`,
  /** stardust (ผงดาว) currency icon, transparent, 256x313 */
  stardust: `${BASE}img/stardust.webp`,
  resWood: `${BASE}img/res-wood.webp`,
  resOre: `${BASE}img/res-ore.webp`,
  resCrystal: `${BASE}img/res-crystal.webp`,
  ticket: `${BASE}img/ticket.webp`,
  egg: `${BASE}img/egg.webp`,
  eggCracking: `${BASE}img/egg-cracking.webp`,
  monument: `${BASE}img/monument.webp`,
  /** Tower items, transparent 128x128 (shown at 20-56 px); the Seal is an empty medallion (its line's emblem goes in the middle) */
  itemKit1: `${BASE}img/items/kit1.webp`,
  itemKit2: `${BASE}img/items/kit2.webp`,
  itemKit3: `${BASE}img/items/kit3.webp`,
  itemRation: `${BASE}img/items/ration.webp`,
  itemHeart: `${BASE}img/items/heart.webp`,
  itemMoonstone: `${BASE}img/items/moonstone.webp`,
  itemSeal: `${BASE}img/items/seal.webp`,
  /** top-down town (farm): the ground map (1600x900) and one sprite per landmark, same 3/4 camera */
  tdMine: `${BASE}img/td-mine.webp`,
  tdShrine: `${BASE}img/td-shrine.webp`,
  tdLumber: `${BASE}img/td-lumber.webp`,
  tdGuild: `${BASE}img/td-guild.svg`,
  tdTraining: `${BASE}img/td-training.svg`,
  tdHall: `${BASE}img/td-hall.webp`,
  tdArena: `${BASE}img/td-arena.webp`,
  tdBoard: `${BASE}img/td-board.webp`,
  tdTower: `${BASE}img/td-tower.webp`,
  tdMarket: `${BASE}img/td-market.webp`,
  tdNest: `${BASE}img/td-nest.webp`,
  /** the Hatchery (its big egg is a layer of its own: it wobbles) and the Dressing Room */
  tdHatch: `${BASE}img/td-hatch.webp`,
  tdHatchEgg: `${BASE}img/td-hatch-egg.webp`,
  tdWardrobe: `${BASE}img/td-wardrobe.webp`,
  /** town decorations between the landmarks (features/town/townIso.ts PROPS_AT) */
  decoFountain: `${BASE}img/deco-fountain.webp`,
  decoSakura: `${BASE}img/deco-sakura.webp`,
  decoBench: `${BASE}img/deco-bench.webp`,
  decoSign: `${BASE}img/deco-sign.webp`,
  /** landmark looks by level (features/town/townLooks.ts; the plain td-<b> above is "complete", Lv5); loaded only when shown */
  tdLumberRuin: `${BASE}img/td-lumber-ruin.webp`,
  tdLumberRepaired: `${BASE}img/td-lumber-repaired.webp`,
  tdLumberGold: `${BASE}img/td-lumber-gold.webp`,
  tdLumberMoon: `${BASE}img/td-lumber-moon.webp`,
  tdMineRuin: `${BASE}img/td-mine-ruin.webp`,
  tdMineRepaired: `${BASE}img/td-mine-repaired.webp`,
  tdMineGold: `${BASE}img/td-mine-gold.webp`,
  tdMineMoon: `${BASE}img/td-mine-moon.webp`,
  tdShrineRuin: `${BASE}img/td-shrine-ruin.webp`,
  tdShrineRepaired: `${BASE}img/td-shrine-repaired.webp`,
  /** reward chest spilling stardust, transparent, 512x504 */
  chest: `${BASE}img/chest.webp`,
  /** 1200x560 leaderboard / profile header (three mochi on podiums) */
  headerLeaderboard: `${BASE}img/header-leaderboard.webp`,
  /** 1200x630 share image with logo (webp + jpg for og:image scrapers) */
  og: `${BASE}img/og.webp`,
  ogJpg: `${BASE}img/og.jpg`,
  /** 1920x1080 landscape home / title background: moon mochi festival, calm centre-left for logo + buttons */
  bgHomeWide: `${BASE}img/bg-home-wide.webp`,
  /** 1920x1080 in-run backdrop behind the panels: soft, dark, low contrast */
  bgGameWide: `${BASE}img/bg-game-wide.webp`,
  /** 512x512 seamless night-sky paper texture for panels (background-repeat or cover) */
  bgPanel: `${BASE}img/bg-panel.webp`,
  /** "rotate your phone" hint: mochi turning a phone sideways, transparent, max 512 px */
  rotatePhone: `${BASE}img/rotate-phone.webp`,
} as const;
export type ImageKey = keyof typeof IMAGES;

/** Every skill that has an icon (same ids as src/sim/skills.ts). */
export const SKILL_ICON_IDS = [
  'strike', 'jab', 'heavy', 'charge', 'shield', 'thorns', 'stoneskin', 'cleanse', 'train', 'ignite', 'feast',
  'frost', 'chill', 'dispel', 'ironwill', 'gear', 'overclock', 'bulwark', 'spikewall', 'execute',
  'flurry', 'rampage', 'inferno', 'shatter', 'timewarp',
  // sim v12 line skills (icons are placeholders copied from a related skill until real art exists)
  'riposte', 'sidestep', 'mend', 'blaze', 'scorch', 'venom', 'plague', 'icelance', 'glacier', 'tailwind',
  // sim v21 💰 gold and ⏳ time lines
  'coin', 'bribe', 'jackpot', 'goldrain', 'tick', 'patience', 'pendulum', 'ageless',
] as const;
export type SkillIconId = (typeof SKILL_ICON_IDS)[number];
/** Round skill badge (archetype colour ring + symbol), transparent 128x128 webp; looks right from 32 to 128 px. */
export const skillIcon = (id: SkillIconId | string) => `${BASE}img/skills/${id}.webp`;

export const LINE_ICON_IDS = ['hit', 'dodge', 'shield', 'heal', 'burn', 'poison', 'ice', 'wind', 'gold', 'time', 'none'] as const;
export type LineIconId = (typeof LINE_ICON_IDS)[number];
/** Line emblem in the same badge style, transparent 128x128 webp (placeholders copied from the old archetype badges). */
export const lineIcon = (line: LineIconId) => `${BASE}img/line/${line}.webp`;
/** Line ring colours used by the badges (handy for matching UI borders / synergy chips). */
export const LINE_COLORS: Record<LineIconId, string> = {
  hit: '#ff9a9a', dodge: '#b6f0c8', shield: '#9ccbff', heal: '#ffb3d9', burn: '#ffb070', poison: '#c49cff', ice: '#9df0ff', wind: '#d8f5a2', gold: '#ffd36e', time: '#b4b8ff', none: '#c6c1e8',
};

export const SFX_NAMES = [
  'click', 'hover', 'buy', 'sell', 'reroll', 'lock', 'unlock', 'pickup', 'drop', 'wish',
  'fight_start', 'hit', 'crit', 'shield', 'freeze', 'burn', 'chain', 'ko',
  'win', 'lose', 'last_chance', 'champion', 'stardust',
] as const;
export type SfxName = (typeof SFX_NAMES)[number];

export const MUSIC_TRACKS = ['town', 'shop', 'battle', 'tower_garden', 'tower_gate', 'tower_lanterns', 'tower_summit', 'victory'] as const;
/** the Tower climb's music for a floor: one piece per 5-floor zone (garden F1-5, gate F6-10, lanterns F11-15, summit F16-20) */
const TOWER_ZONE_TRACKS = ['tower_garden', 'tower_gate', 'tower_lanterns', 'tower_summit'] as const;
export const towerMusic = (floor: number): MusicTrack => TOWER_ZONE_TRACKS[Math.max(0, Math.min(3, Math.floor((floor - 1) / 5)))];
export type MusicTrack = (typeof MUSIC_TRACKS)[number];

export const VOICE_KEYS = [
  'welcome', 'choose_hero', 'shop_open', 'fight', 'victory', 'defeat', 'close_fight', 'ko', 'combo', 'critical',
  'frozen', 'last_chance', 'champion', 'perfect', 'stardust', 'new_day',
] as const;
export type VoiceKey = (typeof VOICE_KEYS)[number];
export type Lang = 'th' | 'en';

/** Every sound exists as .ogg (Vorbis) and .mp3; pass the extension the browser can play. */
export type AudioExt = 'ogg' | 'mp3';
export const sfxUrl = (name: SfxName, ext: AudioExt) => `${BASE}sfx/${name}.${ext}`;
export const musicUrl = (track: MusicTrack, ext: AudioExt) => `${BASE}music/${track}.${ext}`;
/** other music files: the town's `ambient` bed, the `defeat` sting */
export const musicFileUrl = (name: 'ambient' | 'defeat', ext: AudioExt) => `${BASE}music/${name}.${ext}`;
/** story music (features/story): the prologue score and the zone stingers, assets/music/story/<name> */
export const storyMusicUrl = (name: string, ext: AudioExt) => `${BASE}music/story/${name}.${ext}`;
export const voiceUrl = (lang: Lang, key: VoiceKey, ext: AudioExt) => `${BASE}voice/${lang}/${key}.${ext}`;
/** per-hero lines (sim v21, tools/assets/hero-voice.mjs): pick / ult / win, one voice per hero */
export type HeroVoiceKind = 'pick' | 'ult' | 'win';
export const heroVoiceUrl = (lang: Lang, hero: string, kind: HeroVoiceKind, ext: AudioExt) => `${BASE}voice/${lang}/hero/${hero}_${kind}.${ext}`;
/** story narration (features/story): assets/voice/<lang>/story/<key> */
export const storyVoiceUrl = (lang: Lang, key: string, ext: AudioExt) => `${BASE}voice/${lang}/story/${key}.${ext}`;
