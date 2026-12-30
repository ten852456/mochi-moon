import { randomAiBuild } from '../../sim/bot';
import { SIM_VERSION, cdTicks, simCarries, simulate } from '../../sim/combat';
import { HEROES, HEROES_BY_ID, inLine, lineAffinity, ultGain, ultLevel, ultLv2Need, ultRuleText } from '../../sim/heroes';
import { RULES, rulesOf, type RulesId } from '../../sim/rules';
import { explain, reflectEvents, skillDamage, type Explanation } from '../../sim/explain';
import { explainView, resultCardHTML } from '../features/fight/explainView';
import { fightHudHTML, wireHud } from '../features/fight/hud';
import { endPopHTML } from '../features/fight/arenaEnd';
import { curtain, curtainOn } from '../ui/curtain';
import { fatigueStart } from '../../sim/combat';
import * as M from '../features/records/meta';
import * as P from '../features/records/pages';
import * as RC from '../features/records/records';
import * as RU from '../features/records/rank';
import type { BadgeId, TitleId } from '../../shared/rank';
import * as RF from '../features/run-end/runEndFx';
import * as RP from '../features/run-end/replay';
import { LINE_RANK_C, SEAL_D_WINS } from '../../shared/vault';
import * as RunCarry from '../features/run-carry/runCarry';
import { cardBlob, saveCard, shareCard, type CardData } from '../features/run-end/shareCard';
import { hashSeed } from '../../sim/rng';
import * as R from '../features/chain/runChain';
import type * as Chain from '../features/chain/chain';
import { friendlyChainError } from '../features/chain/chainErrors';
import { chainOn, modeKey } from '../features/chain/chainMode';
import type * as Board from '../features/chain/boardChain';
import type * as ChainUi from '../features/chain/chainUi';
import type * as OnboardUi from '../features/chain/onboardUi';
import type { WalletKind } from '../features/chain/ownerWallet';

import { GROUP_ICON, RELICS_BY_ID, relicFitsBuild, relicHint, relicText } from '../../sim/relics';
import { T } from '../../sim/tuning';
import { HASTE_BONUS, POWER_BONUS, activeBonuses, bonusTotals, bonusValue, matches } from '../../sim/links';
import { KEYWORDS, LINE_ICON, LINE_NAME, ROLE_NAME, SKILLS, SKILL_ROLE, TIME_CAP_S, worthOf, chipsOf, lineLabel, lvOf, nextVariants, nodeOf, epicAfter, rarityOf, upgradeDiff, type Keyword, type Variant } from '../../sim/skills';
import type { BlockStat, Bonus, Build, CombatEvent, CombatResult, Mark, SkillInstance } from '../../sim/types';
import { lookKey, myLook, renderChibi, rollLook, setMyWear, wearLook } from '../art/chibi';
import { api, type DuelResult, type FightResponse, type ReplayRecord } from './api';
import { SPEED_KEY, savedSpeed, type CombatScene } from '../features/fight/combatScene';
import { BUILDING_BY_ID } from '../features/town/townData';
import type { TownScene } from '../features/town/townScene';
import type { TowerScene } from '../features/tower/towerScene';
import { dragging, initDrag } from '../features/shop/drag';
import { resetHints, showHints } from '../features/shop/hints';
import { TIMELINE_SECS, timelineHTML } from '../features/shop/timeline';
import { bindChainResize, bonusShort, chainDirs, chainPanelHTML, dragPreview, gapHTML, offerPairsHTML, partnerChip, resetChains, syncChains, targetWords, type Dir } from '../features/shop/chains';
import { COIN as COIN_I, coinFly, coinHTML, goldPillHTML, hudAfterRender, hudHTML, popRow } from '../features/shop/hud';
import { initShopDrag, shopDragging } from '../features/shop/shopdrag';
import { checkUndo, dropUndo, holdUndo, offerUndo, setUndoQueue, snapshot, takeUndo } from '../features/shop/undo';
import { forgetOpenRow, initRowSwipe } from '../features/shop/rowSwipe';
import { holdToBuy, onBuyMode } from '../features/shop/buyMode';
import { dayNewsList, nextStepHTML, runPathHTML } from '../features/shop/runPath';
import * as DS from '../features/shop/daySize';
import * as MM from '../features/arena/modeMoon';
import { planPicks } from '../features/shop/pickForMe';
import { initSlotRow, pickableCard, slotRowHTML } from '../features/shop/slotRow';
import { clearPick, goToPick, picked } from '../features/shop/pick';
import { heroVoice, music, setVoiceHero, sfx, voice } from '../art/audio';
import { skillIcon, towerMusic } from '../art/assets';
import { L, getLang } from '../../shared/i18n';
import { MARKS_EN } from '../i18n/i18n_en';
import { bestRunText } from '../features/chain/runScore';
import { chipText, displayName, onLang, runErr, withLang } from '../i18n/lang';
import { onStagePlaced, panToWorld, setPanHooks, setView, stageView } from './layout';
import { bonusRows, detailTipHTML, showingDetail, simpleDeltaHTML, simpleSkillHTML, simpleTipHTML } from '../ui/infoMode';
import * as D from '../ui/depthUI';
import { simpleText } from '../ui/skillText';
import { skillBlurb } from '../ui/skillBlurb';
import { askAfterRun, feedbackBtnHTML, setFeedbackContext } from './feedback';
import { icon, iconify } from '../ui/icons';
import { morph, once } from '../ui/morph';
import { track } from './track';
import { onNewSession, sessionAway } from './retention';
import { reducedMotion } from '../features/fight/fx';
import { radarHTML } from '../ui/heroStats';
import { coachDone, coachHTML as coachLine, type CoachKey } from '../features/shop/coach';
import { saveBuildCard, type BuildCardImage } from '../features/run-end/shareCard';
import * as FU from '../features/town/farmUI';
import * as GT from '../features/guild/guild';
import * as SL from '../features/guild/spotlight';
import { aboutHTML } from '../features/guild/about';
import { LINE_COLORS } from '../art/assets';
import { lookSeed } from '../features/fight/combatScene';
import { inspectable, setInspectHooks, type Subject } from '../features/guild/inspect';
import { FINDS, heroType, stardustMult } from '../../sim/farm';
import { runStardust } from '../../shared/rewards';
import * as VU from '../features/town/vaultUI';
import * as BV from '../features/town/buildView';
import * as RM from '../features/town/roomsUI';
import * as TH from '../features/town/townHud';
import * as TU from '../features/tower/towerUI';
import * as MK from '../features/market/marketUI';
import * as FS from '../features/tutorial/firstSteps';
import * as FW from '../features/tutorial/firstWeek';
import * as DC from '../features/town/defenseCard';
import * as DU from '../features/town/duelCard';
import * as DG from '../features/town/dailyGift';
import * as WB from '../features/town/welcomeBack';
import * as DE from '../features/event/dailyEvent';
import { cleanEvent, eventFightOpts, type DailyEvent } from '../../sim/events';
import { esc } from '../ui/html';
import * as IC from '../features/town/itemCards';
import { initHotkeys, keyName, typingOrModified } from '../ui/hotkeys';
import { initLayers, openLayer, syncLayers, type LayerSpec } from '../ui/layers';
import { LAYOUT, matches as screenIs, mq } from './breakpoints';

export interface Stage {
  town: TownScene;
  /** null until needed (the arena: built in idle time after the town came up) */
  combat: CombatScene | null;
  tower: TowerScene | null;
  needCombat(): Promise<CombatScene>;
  /** finish = false: build it in small idle steps instead of at once */
  needTower(finish?: boolean): Promise<TowerScene>;
  show(key: 'town' | 'combat' | 'tower'): void;
}

type View =
  | 'town' | 'title' | 'shop' | 'relic' | 'fighting' | 'result' | 'lastchance' | 'mark' | 'over' | 'replay' | 'replayDone'
  | 'profile' | 'leaderboard' | 'towerClimb'
  /** the Hex mode's own screen lies over the game (src/web/pick) */
  | 'hexRun'
  /** the Knight demo of a new browser (features/demo): the Tower scene with its own controls on top */
  | 'demo';

// ---------- C2: fight names, end-of-run reward, profile / leaderboard / scouting state ----------
/** damage events of the fight on screen that are thorns reflections (the thorns skill also uses src 'thorns') */
let logRefl = new Set<CombatEvent>();
/** run whose reward is being / has been asked for this session */
const claimAsked = new Set<string>();
const pendingClaim = new Set<string>();
let profileData: M.Profile | null = null;
let profileLoading = false;
let lbPeriod: M.Period = 'moon';
/** chain mode: the board row whose disclosed build is shown (its rank), or null */
let lbBuildRank: number | null = null;
/** the player chose a leaderboard tab: it stays on the next visits */
let lbPicked = false;
/** this player has a Ranked run: Moon Points, a Ranked run in this browser's history, or one in progress */
const playedRanked = () => (RU.cachedRank()?.pts ?? 0) > 0 || run?.mode === 'ranked' || M.localHistory().some((h) => h.mode === 'ranked');
let lbData: M.Leaderboard | null = null;
let lbLoading = false;
/** "you" in the current language (fight names, explanations) */
const youName = () => L('คุณ', 'You');
/** the player's own name for the battle start and the HP bar (none yet: undefined, and "You" stays) */
function myFightLabel(name: string): string | undefined {
  const mine = name === youName() ? myShownName() : null;
  return mine && mine !== 'ผู้เล่น' ? displayName(mine) : undefined;
}
/** Opponent label: real name, or AI + tier. Never "คุณ" (that is you). Server names are mapped to the current language. */
function oppLabel(o: { name: string; ai: boolean; tier?: unknown }) {
  const nm = o.name && o.name !== 'คุณ' ? displayName(o.name) : L('คู่ต่อสู้', 'Opponent');
  if (!o.ai) return nm;
  const tier = M.tierLabel(o.tier);
  const base = /^AI\b/.test(nm) ? nm : `${nm} · AI`;
  return `${base}${tier ? ` (${tier})` : ''}`;
}

const $panel = document.getElementById('panel') as HTMLElement;
let scene!: CombatScene;
let stage!: Stage;
/** the building whose window is open in town (null = just the map) */
let selected: string | null = null;
/** the building whose window already played its pop-in (re-renders while it is open do not replay it) */
let popped: string | null = null;
/** town screen: the card under the map (phones) / the open card (wide screens: a chip opens it), the restore window */
let townTab: TH.TownTab | null = 'today';
/** the player picked a card (or closed it) on a wide screen; until then Today opens by itself while the first steps
 * run and the map stays clear after (UI audit 2026-12-10: two side panels covered the Hall, the Mine and the Board) */
let townTabPicked = false;
/** a short upright phone: Today's whole list is open as a sheet over the map (its slim bar shows the next step) */
let todayOpen = false;
const wideTown = () => screenIs('wide');
/** the town's short landscape layout (farm.css: (--wide) and (--h-sm)): both cards stay folded */
const shortTown = () => screenIs(...LAYOUT.phoneSide);
let restoreOpen = false;
let run: R.RunState | null = null;
let view: View = 'title';
/** seed of the next run: it also decides which heroes are offered. Kept until a run starts, so leaving the screen does not re-roll. */
let nextSeed: number | null = null;
/** the guided tutorial's way to pick `nextSeed` from the Casual offer a seed gives (guide.ts; null = no guide) */
let seedPick: ((offer: (seed: number) => string[]) => number) | null = null;
/** the offer inputs (usable heroes, first-runs guarantee) `seedPick` last picked for */
let seedPickKey = '';
/** v5.1: the Ranked offer's seed comes from the server (prize safety): the same one until a Ranked run starts with it */
let rankedSeed: number | null = null;
let rankedAsk: 'idle' | 'loading' | 'error' = 'idle';
/** bumped whenever the Ranked offer is used up or replaced: an answer to an older request is dropped (Codex review) */
let rankedGen = 0;
/** the hero-pick launch animation is playing (a re-render must not allow a second start) */
let launching = false;
/** on-chain mode (opt-in: /play?chain=1; the server game is the default): connection state; the hero choices of a run being started (from the chain's VRF) */
let C: typeof Chain;
let CU: typeof ChainUi;
let CB: typeof Board;
let OU: typeof OnboardUi;
let chainConn: 'off' | 'connecting' | 'ready' | 'error' = chainOn() ? 'connecting' : 'off';
let chainChoices: string[] | null = null;
/** their day-1 shops (published by the program with the choices) */
let chainPreview: Record<string, (R.Offer | null)[]> | null = null;
/** the coming run's cosmetic seed (chain): the offered heroes are shown with the look the run will have */
let chainLook = 0;
let chainStarting = false;
/** no automatic chain offer draw before this time (ms): set when one fails */
let chainOfferRetryAt = 0;
/** the arena mode of the hero offer on chain (a paid Ranked offer is kept until a hero is picked) */
let chainChoiceMode: Chain.ChainMode = 'casual';
/** the run rules of the chain's hero offer (a Casual offer: Classic or Moon Sprint) */
let chainChoiceRules: RulesId = 'classic';
/** the chain offer on screen is the guided run's (begin_guided), and the guided run was asked for on this page */
let chainChoiceGuided = false;
let chainGuideAsked = false;
/** Ranked on chain: the player pressed "draw" (a ticket is only spent on purpose, never by opening the tab) */
let chainRankedAsk = false;
let last: FightResponse | null = null;
let lastDay = 0;
let lastDamage = 0;
/** run hearts just before the last fight (the run's HP is clamped at 0 after a fatal loss, so it can't be rebuilt) */
let lastHearts = 0;
/** skills the last lost fight's explanation advised: the next shop marks their cards (💡) */
let tipIds: string[] = [];
/** the day the "you can still buy something" nudge was shown (simple mode: once a day, the next press fights) */
let goldNudgeDay = 0;
/** the build used in the last fight (stats are indexed by its skills) */
let lastBuild: Build | null = null;
let replayResult: CombatResult | null = null;
let replay: ReplayRecord | null = null;
/** the Moon Duel (or rematch) whose fight is the open replay: its result screen says what it paid; `build` = my pick */
let duelOut: (DuelResult & { build?: string }) | null = null;
let busy = false;
/** a fight request is on its way to the server: the shop's FIGHT button says "Finding an opponent…" */
let fightWait = false;
/** the FIGHT button while the server finds the opponent */
const findingBtn = () => `<button class="primary fightbtn finding" data-a="fight" disabled aria-busy="true"><span class="fb-find" role="status">⚔ ${L('กำลังหาคู่ต่อสู้…', 'Finding an opponent…')}</span></button>`;
// ---------- audio cues (music per screen, one-shot voice/sfx when a screen is entered) ----------
let shownView: View | null = null;
/** the last fight was close (winner at ≤10% HP): the result screen says so out loud */
let lastClose = false;
let lastShopDay = 0;
let welcomed = false;
let heroPrompted = false;
function onEnterView(v: View) {
  if (v === 'town' || v === 'profile' || v === 'leaderboard') {
    music('town');
    if (!welcomed) {
      welcomed = true;
      voice('welcome');
    }
  } else if (v === 'towerClimb') {
    music(towerMusic(1)); // the climb switches to each zone's piece as it reaches it (towerScene)
  } else if (v === 'title') {
    music('town');
    if (!runActive() && !heroPrompted) {
      heroPrompted = true;
      voice('choose_hero');
    }
  } else if (v === 'hexRun') {
    music('shop');
  } else if (v === 'replayDone' && hexShow) {
    music(hexShow.res.won ? 'victory' : 'town');
  } else if (v === 'shop') {
    music('shop');
    if (run && run.day !== lastShopDay) {
      voice(lastShopDay ? 'new_day' : 'shop_open');
      lastShopDay = run.day;
    }
  } else if (v === 'result') {
    if (last?.won) {
      music('victory');
      setTimeout(() => sfx('stardust'), 650); // the prize strip lands
    }
    if (lastClose) voice('close_fight');
  } else if (v === 'lastchance') {
    sfx('last_chance');
    voice('last_chance');
  } else if (v === 'over') {
    if (run?.phase === 'won') {
      music('victory');
      sfx('champion');
      voice(run.losses === 0 ? 'perfect' : 'champion');
    } else music('town');
  }
}
let toast = '';
let names: [string, string] = ['', ''];
/** recomputes `names` in the current language (set when a fight starts; used after a language change) */
let namesFn: () => [string, string] = () => names;
/** untranslated names of the fight on screen (they seed the AI's look, which must not change with the language) */
let seedNames: [string, string] = ['', ''];
let confirmConcede = false;
/** skill tree window: which skill, the variant you own (null = not owned) and the variant the shop offers */
let treeOpen: { id: string; cur: string | null; offer: string | null; own?: number; shop?: number } | null = null;

// ---------- storage (per-browser convenience only; may be unavailable) ----------
/** the run in progress: one per game (the server game's and the on-chain game's, chainMode.modeKey) */
const RUN_KEY = modeKey('arena.run.v7');
const NAME_KEY = 'arena.name';
function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode etc. */
  }
}
function fetchStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
const saveRun = () => store(RUN_KEY, run ? JSON.stringify(run) : null);
function loadRun(): R.RunState | null {
  try {
    // a run from another run version is carried on when it can be, else set aside to be closed with the server and
    // explained to the player (features/run-carry): it is never dropped without a word
    return RunCarry.carryRun(JSON.parse(fetchStore(RUN_KEY) ?? 'null'), () => store(RUN_KEY, null));
  } catch {
    return null;
  }
}
/** the name sent to the server: "ผู้เล่น" (empty) makes the server pick a unique Mochi-1234 name */
/** chain mode: the connected wallet's claimed name#TAG (features/chain/chainUi.ts setOnNamed) */
let chainNamed: { owner: string; name: string } | null = null;
/** the name on the player's own pages and cards: on chain the wallet's (none yet: null), else the server's */
function myShownName(): string | null {
  if (!chainOn()) return M.serverName() ?? playerName();
  return chainNamed && chainNamed.owner === C?.chainInfo()?.owner ? chainNamed.name : null;
}
const playerName = () => (fetchStore(NAME_KEY) || 'ผู้เล่น').slice(0, 24);

// ---------- helpers ----------
/** "★ ท่าไม้ตาย เงาจันทร์: when · what" for hero cards */
function ultHTML(h: (typeof HEROES)[number]) {
  return `<b>★ ${L('ท่าไม้ตาย', 'Ultimate')} ${h.ult.name}</b> (${L(`${ultRuleText(true)} · skill สาย${LINE_NAME[h.line]}แรงขึ้น ${Math.round((lineAffinity(h.id) - 1) * 100)}% (ถนัดสาย)`, `${ultRuleText(false)} · ${LINE_NAME[h.line]} skills are ${Math.round((lineAffinity(h.id) - 1) * 100)}% stronger (line mastery)`)}): ${h.ult.trigger} → ${h.ult.effect}`;
}
/** rarity of an upgrade branch (rare = any Lv3, epic = the big ones): a gold / purple tag */
function rarityTag(k: { id: string; v: string } | null) {
  const r = k ? rarityOf(k.id, k.v) : 'common';
  if (r === 'common') {
    // a Lv2 upgrade whose next branch is epic says so (the random branch rule stays: Lv3 picks one of two)
    const e = k ? epicAfter(k.id, k.v) : null;
    return e ? ` <span class="mark rarity-path" data-codex="rarity" title="${esc(L('อัป Lv3 จากทางนี้ เลือกทางมหากาพย์ได้', 'the Lv3 after this branch can be the epic one'))}">${L(`◆ ทางสู่ ${SKILLS[k!.id].tree[e].name}`, `◆ leads to ${SKILLS[k!.id].tree[e].name}`)}</span>` : '';
  }
  const what = r === 'epic' ? L('ทาง Lv3 ที่เปลี่ยนวิธีเล่นของ skill', 'a Lv3 branch that changes how the skill plays') : L('ทาง Lv3 ที่ตัวเลขเด่น', 'a Lv3 branch with standout numbers');
  return ` <span class="mark rarity-${r}" data-codex="rarity" data-ttxt="${esc(`<div class="tt-h"><b>${D.rarityName(r)}</b></div><div class="desc">${what}</div>`)}">${r === 'epic' ? L('◆ มหากาพย์', '◆ EPIC') : L('◇ หายาก', '◇ RARE')}</span>`;
}
/** "★★" after a Lv3 skill's name (sim v17) */
const starTag = (n = 0) => D.starPips(n);
/** what one more star gives, as a diff line */
const starDiff = (n: number) =>
  `<div class="sc-gain">${L(`ดาวที่ ${n}: `, `Star ${n}: `)}<b>${esc(D.starStep(n))}</b><br><small>${L('รวมแล้ว', 'in total')}: ${esc(D.starGain(n))}</small></div>`;
/** relics of the run as small chips with their text in the tooltip */
function relicsHTML(ids: string[] = [], day = run?.day ?? 1) {
  return D.relicTrayHTML(ids, day, false, rulesOf(run).relicDays);
}
/** upgrade card: before → after of each headline number; a number that gets worse is marked ▼ in red */
function upDiffHTML(owned: SkillInstance, o: R.Offer) {
  const diff = upgradeDiff(nodeOf(owned), nodeOf({ id: o.id, v: o.v }), getLang() !== 'en');
  if (!diff.length) return '';
  return `<div class="up-diff">${diff.map((d) => `<span class="${d.worse ? 'worse' : 'better'}">${esc(d.text)}${d.worse ? '▼' : ''}</span>`).join(' · ')}</div>`;
}
/** the same changes as green pills, inside the card's scrolling text: a phone's small card shows these in place of
    its stat chips (the new numbers are the stats), so a long list scrolls in the card and never spills out of it */
function upChipsHTML(owned: SkillInstance, o: R.Offer) {
  if (o.star) return `<span class="up-chips">${starDiff(o.star)}</span>`;
  const diff = upgradeDiff(nodeOf(owned), nodeOf({ id: o.id, v: o.v }), getLang() !== 'en');
  if (!diff.length) return '';
  return `<span class="up-chips">${diff.map((d) => `<span class="upc ${d.worse ? 'worse' : 'better'}">${esc(d.text)}${d.worse ? ' ▼' : ''}</span>`).join('')}</span>`;
}
/** selling list skill i lowers the ultimate: "★ Lv2 → Lv1" (empty when it doesn't) */
function sellDrop(r: R.RunState, i: number) {
  const b = R.toBuild(r);
  const now = ultLevel(b);
  const after = ultLevel({ ...b, skills: r.skills.filter((_, j) => j !== i).slice(0, R.slotsOf(r)) });
  if (after >= now) return '';
  return L(`★ ท่าไม้ตาย Lv${now} → ${after ? `Lv${after}` : 'ล็อก'}`, `★ ult Lv${now} → ${after ? `Lv${after}` : 'locked'}`);
}
/** shop card tag: "★ +1 ชิ้น" when the offer is an ult piece ("ปลด Lv1!" when it unlocks a level), "ถนัด" for other in-line cards */
function ultTagHTML(r: R.RunState, o: R.Offer) {
  if (!inLine(r.hero, o.id)) return '';
  const b = R.toBuild(r);
  const lv2 = D.ultLv2Step(r.hero, b.skills, o, r.rules);
  if (lv2 && ultLevel(b) >= 1) return `<span class="mark ult-lv2" data-codex="hero:${r.hero}" title="${esc(L(ultRuleText(true, ultLv2Need(r)), ultRuleText(false, ultLv2Need(r))))}">${esc(lv2)}</span>`;
  const g = ultGain(b, o);
  const aff = `${L('ถนัดสาย', 'line mastery')} +${Math.round((lineAffinity(r.hero) - 1) * 100)}%`;
  if (!g.pieces) return `<span class="mark ult-aff" title="${esc(aff)}">${L('ถนัด', 'mastery')}</span>`;
  const up = g.lv > ultLevel(b);
  // a new line skill = +1 piece; an upgrade to Lv3 = one of the 2 Lv3 that Lv2 needs
  const what = o.v ? L('★ Lv3 สู่ท่าไม้ตาย Lv2', '★ Lv3 toward ult Lv2') : L('★ ท่าไม้ตาย +1', '★ ult +1');
  const txt = up ? `${what} · ${L(`ปลด Lv${g.lv}!`, `ult Lv${g.lv}!`)}` : what;
  return `<span class="mark ult-piece${up ? ' ult-up' : ''}" title="${esc(`${L('ชิ้นท่าไม้ตาย', 'ultimate piece')} · ${aff}`)}">${txt}</span>`;
}
/** a hero's own unique card already wears the gold ★ tag: a second "ult +1" chip only pushes the Buy button off a sideways phone, so keep it only when it unlocks a level */
function uniqUltTag(unique: boolean | string | undefined, tag: string) {
  return unique && !tag.includes('ult-up') ? '' : tag;
}
/** shop: "★ เงาจันทร์ 2/3" ult piece counter for the run's build */
function ultProgressHTML(r: R.RunState) {
  return D.ultChecklistHTML(r.hero, R.toBuild(r).skills, r.rules);
}
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
const randSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];

/** Icon + number chips for a skill variant; each chip explains its keyword on hover / tap. haste = connect-bonus cooldown cut */
function chipsHTML(k: Pick<SkillInstance, 'id' | 'v' | 'mark'>, haste = 0) {
  return `<span class="chips-row info-det">${chipsOf(nodeOf(k), cdTicks(k, haste))
    .map((c) => `<span class="kw kw-${c.kw}" data-kw="${c.kw}">${esc(chipText(c.text))}</span>`)
    .join('')}</span>${simpleSkillHTML(k, haste)}`;
}

/** Name, level, mark, chips and connect bonuses of a skill (one list row). on = its active bonuses. */
function skillLine(k: Pick<SkillInstance, 'id' | 'v' | 'mark' | 'markHidden' | 'bonus' | 'star'>, on: Set<number> | null = null, haste = 0, dir?: (bi: number) => Dir) {
  const mark = D.markBadge(k) + starTag(k.star);
  const lv = lvOf(k.v);
  const pips = `<i class="lvpips" aria-hidden="true">${Array.from({ length: R.MAX_LV }, (_, j) => `<i class="${j < lv ? 'on' : ''}"></i>`).join('')}</i>`;
  return `<span class="nm">${nodeOf(k).name} <small>Lv${lv}</small>${pips}${mark}</span>${chipsHTML(k, haste)}${bonusChips(k.bonus ?? [], lvOf(k.v), on, null, dir)}`;
}

// ---------- connect bonuses ----------
const BONUS_ICON: Record<Bonus['e'], string> = { dmg: '⚔', shield: '⛨', haste: '»', power: '✦', trigger: '⚡' };
const targetName = (t: string) =>
  t.startsWith('line:') ? L(`skill สาย${LINE_NAME[t.slice(5) as 'hit']}`, `a ${LINE_NAME[t.slice(5) as 'hit']} line skill`) : SKILLS[t]?.name ?? t;
function bonusEffect(b: Bonus, lv: number) {
  const v = bonusValue(b.e, lv);
  return {
    dmg: L(`skill นี้ทำดาเมจ +${v} ทุกครั้งที่ตี`, `this skill deals +${v} damage on every hit`),
    shield: L(`ทุกครั้งที่ skill นี้ทำงาน คุณได้โล่ +${v}`, `each time this skill works, you gain +${v} shield`),
    haste: L(`คูลดาวน์ของ skill นี้สั้นลง ${Math.round(HASTE_BONUS * 100)}%`, `this skill's cooldown is ${Math.round(HASTE_BONUS * 100)}% shorter`),
    power: L(`ตัวเลขทุกอย่างของ skill นี้แรงขึ้น ${Math.round(POWER_BONUS * 100)}%`, `every number of this skill is ${Math.round(POWER_BONUS * 100)}% stronger`),
    trigger: L(
      'เมื่อ skill นี้ทำงาน ตัวที่ติดกันนั้นทำงานทันทีด้วย (คูลดาวน์ของตัวนั้นไม่รีเซ็ต)',
      'when this skill works, that neighbour works right away too (its cooldown does not reset)',
    ),
  }[b.e];
}
const bonusText = (b: Bonus, lv: number) =>
  L(`ติดกับ <b>${targetName(b.t)}</b> (ช่องบนหรือล่าง): ${bonusEffect(b, lv)}`, `Next to <b>${targetName(b.t)}</b> (slot above or below): ${bonusEffect(b, lv)}`);
/**
 * Small chips for connect bonuses. on = active ones (null = not in the list yet).
 * can = for shop offers: bonuses an owned skill could switch on.
 */
function bonusChips(bonus: Bonus[], lv: number, on: Set<number> | null, can: Set<number> | null = null, dir: (bi: number) => Dir = () => 'any') {
  if (!bonus.length) return '';
  const states: ('on' | 'can' | 'off')[] = [];
  const tips: string[] = [];
  const chips = bonus.map((b, bi) => {
      const st = on?.has(bi) ? 'on' : can?.has(bi) ? 'can' : 'off';
      const tip = `<div class="tt-h"><b>${L('🔗 โบนัสเชื่อมต่อ', '🔗 Connect bonus')}</b></div><div class="desc">${bonusText(b, lv)}</div>${
        st === 'on'
          ? `<div class="ok">${L('✓ ทำงานอยู่', '✓ Active')}</div>`
          : st === 'can'
            ? `<div class="muted small">${L('คุณมี skill ที่เปิดโบนัสนี้ได้ วางให้ติดกัน', 'You own a skill that switches this on: put them next to each other')}</div>`
            : `<div class="muted small">${L('ยังไม่ทำงาน: วาง skill ที่ตรงเงื่อนไขไว้ช่องบนหรือล่าง', 'Not active: put a matching skill in the slot above or below')}</div>`
      }`;
      states.push(st);
      tips.push(tip);
      return partnerChip(b, lv, st, st === 'on' ? dir(bi) : 'any', tip);
    });
  return bonusRows(chips, bonus, lv, states, tips);
}

/** tooltip of an offer's own connect bonus (shop card "pairs with" chips) */
const offerTip = (b: Bonus, owned: boolean) =>
  `<div class="tt-h"><b>${L('🔗 โบนัสเชื่อมต่อ', '🔗 Connect bonus')}</b></div><div class="desc">${bonusText(b, 1)}</div>${
    owned
      ? `<div class="ok">${L('✓ คุณมี skill ที่เปิดโบนัสนี้ได้ วางให้ติดกัน', '✓ You own a skill that switches this on: put them next to each other')}</div>`
      : `<div class="muted small">${L('ยังไม่มี skill ที่ตรงเงื่อนไข', 'You don’t own a matching skill yet')}</div>`
  }`;

// ---------- skill tree window ----------
function treeNode(id: string, v: Variant, cur: string | null, offer: string | null) {
  const n = SKILLS[id].tree[v];
  let cls = '';
  let tag = '';
  if (cur !== null) {
    if (v === cur) [cls, tag] = ['cur', L('ตอนนี้', 'now')];
    else if (cur.startsWith(v)) cls = 'past';
    else if ((nextVariants(cur) as string[]).includes(v)) [cls, tag] = ['next', L('ขั้นถัดไป', 'next')];
    else if (!v.startsWith(cur)) [cls, tag] = ['gone', L('ไปไม่ได้แล้ว', 'closed')];
  }
  if (v === offer) [cls, tag] = [`${cls} offer`, L('ในร้าน', 'in shop')];
  return `<div class="tnode ${cls}"><div class="tn-h"><b>${n.name}</b> <small>Lv${lvOf(v)}</small>${tag ? ` <span class="tn-tag">${tag}</span>` : ''}</div>${chipsHTML({ id, v })}</div>`;
}
function treeHTML() {
  if (!treeOpen) return '';
  const { id, cur, offer } = treeOpen;
  const d = SKILLS[id];
  const branch = (b: 'a' | 'b') => `<div class="tbranch">
      <div class="tb-h">${L('ทาง', 'Branch')} ${b.toUpperCase()}: ${d.tree[b].style ?? ''}</div>
      <div class="tb-row">${treeNode(id, b, cur, offer)}<span class="tarrow" aria-hidden="true">→</span>
        <div class="tleaves">${treeNode(id, `${b}1` as Variant, cur, offer)}${treeNode(id, `${b}2` as Variant, cur, offer)}</div></div>
    </div>`;
  return `<div class="modal tree-modal" data-a="treeClose"><div class="modal-box line-${d.line}" role="dialog" aria-modal="true" aria-label="${L('ต้นไม้ skill', 'Skill tree')} ${d.name}">
    <div class="modal-h"><b>${L('ต้นไม้ skill', 'Skill tree')}: ${d.name}</b> <span class="muted small">${lineLabel(d.line)}${d.hero ? L(' · เฉพาะฮีโร่', ' · hero only') : ''}</span>
      <button class="small ghost" data-a="treeClose">${L('ปิด ✕', 'Close ✕')}</button></div>
    <p class="muted small">${L(
      'Lv1 → เลือกได้ 1 ใน 2 ทางที่ Lv2 → แต่ละทางแยกอีก 2 ทางที่ Lv3 · ร้านจะสุ่มเสนอ 1 ทางของขั้นถัดไปให้ ซื้อแล้วย้อนกลับไม่ได้',
      'Lv1 → pick 1 of 2 branches at Lv2 → each branch splits into 2 more at Lv3 · the shop offers 1 random step of the next level; once bought, there is no going back',
    )}</p>
    <div class="tree">
      <div class="troot">${treeNode(id, '', cur, offer)}</div>
      <div class="tbranches">${branch('a')}${branch('b')}</div>
    </div>
    ${sheetActions()}
  </div></div>`;
}

/** The detail sheet's action bar (hold / right-click a card or a row): the buttons simple mode keeps off the card. */
function sheetActions() {
  const r = run;
  if (!r || view !== 'shop' || !treeOpen) return '';
  const { own, shop } = treeOpen;
  if (own !== undefined && r.skills[own]) {
    const k = r.skills[own];
    const nm = nodeOf(k).name;
    const drop = sellDrop(r, own);
    return `<div class="sheet-acts">
      <button class="ghost" data-a="sheetMove" data-i="-1" ${own === 0 ? 'disabled' : ''} aria-label="${esc(L(`เลื่อน ${nm} ขึ้น`, `Move ${nm} up`))}">▲</button>
      <button class="ghost" data-a="sheetMove" data-i="1" ${own === r.skills.length - 1 ? 'disabled' : ''} aria-label="${esc(L(`เลื่อน ${nm} ลง`, `Move ${nm} down`))}">▼</button>
      <button class="sell${drop ? ' sell-warn' : ''}" data-a="sheetSell" data-i="${own}">${L('ขาย', 'Sell')} +${R.sellPrice(k)} ${COIN_I}${drop ? ` <small>${esc(drop)}</small>` : ''}</button>
    </div>`;
  }
  if (shop !== undefined && r.shop[shop]) {
    const o = r.shop[shop]!;
    const locked = R.isLocked(r, shop);
    const why = offerWhy(r, shop);
    const up = R.upgradeOf(r, o);
    const pick = !!up && R.offerChoices(r, o).length > 1; // two branches: the branch picker decides
    const verb = pick ? L('เลือกทาง ▸', 'Pick a branch ▸') : o.star && up ? L(`เพิ่มดาว ★${o.star}`, `Add star ★${o.star}`) : up ? L('อัปเกรด', 'Upgrade') : L('ซื้อ', 'Buy');
    return `<div class="sheet-acts">
      <button class="ghost lock${locked ? ' on' : ''}" data-a="lock" data-i="${shop}" aria-pressed="${locked}">${locked ? L('🔒 ล็อกอยู่', '🔒 Locked') : L('🔓 เก็บไว้พรุ่งนี้', '🔓 Keep for tomorrow')}</button>
      <button class="primary" data-a="${pick ? 'sheetBranch' : 'sheetBuy'}" data-i="${shop}" ${why ? 'disabled' : ''}>${buyLabel(why, verb, R.priceOf(o), r.gold < R.priceOf(o))}</button>
    </div>`;
  }
  return '';
}

/** Open the detail sheet for a shop card ("s:i") or a list row ("g:i"). */
function openSheet(key: string) {
  const r = run;
  if (!r || view !== 'shop') return;
  const i = Number(key.slice(2));
  if (key.startsWith('s:')) {
    const o = r.shop[i];
    if (!o) return;
    const up = R.upgradeOf(r, o);
    treeOpen = { id: o.id, cur: up ? up.v : null, offer: o.v, shop: i };
  } else {
    const k = r.skills[i];
    if (!k) return;
    treeOpen = { id: k.id, cur: k.v, offer: null, own: i };
  }
  coachDone('detail');
  clearPick($panel);
  hideTip();
  sfx('click');
  render();
}
/** ⓘ button that opens the skill tree. cur = variant you own (null = not owned), offer = variant in the shop */
const treeBtn = (id: string, cur: string | null, offer: string | null) =>
  `<button class="small ghost info" data-a="tree" data-i="${id}" data-own="${cur !== null ? 1 : 0}" data-cur="${cur ?? ''}" data-offer="${offer ?? ''}" aria-label="${L('ดูต้นไม้ skill', 'See the skill tree')}" title="${L('ดูต้นไม้ skill ทั้งหมด', 'See the whole skill tree')}">ⓘ</button>`;

/** Keyword tooltip: icon, name and meaning. */
function kwTip(kw: Keyword) {
  const x = KEYWORDS[kw];
  return `<div class="tt-h"><b>${x.icon} ${x.name}</b></div><div class="desc">${x.desc}</div>`;
}

/** Hover details for a skill: name, chips, each keyword explained, the branch it is on. */
/** popover: does this skill count toward the hero's ★ ultimate? (playtest: "I can't tell how each hero unlocks its ult") */
function ultRowHTML(id: string) {
  const r = run;
  const h = r ? HEROES_BY_ID[r.hero] : null;
  if (!r || !h) return '';
  const owned = r.skills.filter((x) => inLine(r.hero, x.id)).length;
  if (inLine(r.hero, id))
    return `<div class="sp-ult yes">★ ${L(`นับเป็นชิ้นท่าไม้ตาย <b>${esc(h.ult.name)}</b> (มีแล้ว ${owned}/3)`, `Counts toward <b>${esc(h.ult.name)}</b> (you have ${owned}/3)`)}</div>`;
  return `<div class="sp-ult no">☆ ${L(`ไม่นับท่าไม้ตาย: ${esc(h.name)} ใช้ skill สาย ${lineLabel(h.line)}`, `Doesn’t count toward the ult: ${esc(h.name)} needs ${lineLabel(h.line)} skills`)}</div>`;
}
/** popover for 💰 / ⏳ skills: the number it really has now (worth of this run's build) or at 5 / 10 / 20 s */
function scaleRowHTML(k: Pick<SkillInstance, 'id' | 'v'>) {
  const n = nodeOf(k);
  const hit = n.fx.find((e) => e.k === 'hit' && (e.perWorth || e.perSec)) as Extract<(typeof n.fx)[number], { k: 'hit' }> | undefined;
  const other = n.fx.find((e) => (e.k === 'shield' || e.k === 'heal') && (e.perWorth || e.perSec)) as { k: 'shield' | 'heal'; n: number; perWorth?: number; perSec?: number } | undefined;
  const e = hit ?? other;
  if (!e) return '';
  const word = hit ? L('ตี', 'hit') : e.k === 'shield' ? L('โล่', 'shield') : L('ฟื้น', 'heal');
  if (e.perWorth) {
    const r = run;
    const w = r ? Math.round(worthOf(r.skills) * (HEROES_BY_ID[r.hero]?.hooks.worth?.() ?? 1)) : 0;
    if (!r) return '';
    const v = Math.round(e.n + e.perWorth * w);
    return `<div class="sp-scale">💰 ${L(`มูลค่า build ตอนนี้ <b>${w}</b> → ${word} ≈ <b>${v}</b> (อัปเกรด skill ไหนก็ได้ ตัวนี้ยิ่งแรง)`, `Build worth now <b>${w}</b> → ${word} ≈ <b>${v}</b> (upgrading any skill makes this stronger)`)}</div>`;
  }
  const at = (t: number) => Math.round(e.n + (e.perSec ?? 0) * Math.min(TIME_CAP_S, t));
  return `<div class="sp-scale">⏳ ${L(`${word}ที่วินาที 3 / 10 / 20: <b>${at(3)}</b> → <b>${at(10)}</b> → <b>${at(20)}</b>`, `${word} at 3 / 10 / 20 s: <b>${at(3)}</b> → <b>${at(10)}</b> → <b>${at(20)}</b>`)}</div>`;
}
/** popover: what this skill can turn into next */
function nextRowHTML(k: Pick<SkillInstance, 'id' | 'v'>) {
  const nx = nextVariants(k.v);
  if (!nx.length) return '';
  const d = SKILLS[k.id];
  return `<div class="sp-next"><span class="muted">${L(`อัปเป็น Lv${lvOf(k.v) + 1} ได้ 2 ทาง:`, `Lv${lvOf(k.v) + 1} has 2 paths:`)}</span> ${nx
    .map((v) => `<b>${esc(d.tree[v].name)}</b>${d.tree[v].style ? ` <small class="muted">(${esc(d.tree[v].style!)})</small>` : ''}`)
    .join(` <span class="muted">${L('หรือ', 'or')}</span> `)}</div>`;
}

function tipBody(k: Pick<SkillInstance, 'id' | 'v' | 'mark' | 'bonus'>, note = '', on: Set<number> | null = null) {
  const d = SKILLS[k.id];
  const node = nodeOf(k);
  const kws = [...new Set(chipsOf(node).map((c) => c.kw))].filter((kw) => kw !== 'cd');
  const branch = k.v.length >= 1 ? d.tree[k.v[0] as 'a' | 'b'].style : '';
  const blurb = skillBlurb(k.id);
  return `<div class="sk-pop"><div class="tt-h line-${d.line} sp-head"><img class="sp-icon" src="${skillIcon(k.id)}" alt=""><div><b>${node.name}</b> <small>Lv${lvOf(k.v)}</small>${d.hero ? ` <span class="mark">${L('เฉพาะ', 'unique')}</span>` : ''}
      ${k.mark ? ` <span class="mark">${R.MARK_INFO[k.mark].name}</span>` : ''}
    <div class="muted small">${lineLabel(d.line)}${SKILL_ROLE[d.id] ? ` · ${ROLE_NAME[SKILL_ROLE[d.id]]}` : ''}${branch ? L(` · ทาง${branch}`, ` · ${branch}`) : ''}${k.v ? L(` · มาจาก ${d.name}`, ` · from ${d.name}`) : ''}</div></div></div>
    ${blurb ? `<p class="sp-blurb">${esc(blurb)}</p>` : ''}
    ${simpleTipHTML(k, on)}${scaleRowHTML(k)}${ultRowHTML(k.id)}${nextRowHTML(k)}</div><div class="info-det">
    <div>${chipsHTML(k)}</div>
    <ul class="kwlist">${kws.map((kw) => `<li><b>${KEYWORDS[kw].icon} ${KEYWORDS[kw].name}</b> ${KEYWORDS[kw].desc}</li>`).join('')}</ul>
    ${k.bonus?.length ? `<div class="muted small">${L('โบนัสเชื่อมต่อ (skill ช่องบนหรือล่าง):', 'Connect bonuses (skill above or below):')}</div><ul class="kwlist bonus">${k.bonus.map((b, bi) => `<li class="${on?.has(bi) ? 'on' : ''}">🔗${BONUS_ICON[b.e]} ${bonusText(b, lvOf(k.v))}${on?.has(bi) ? ' <b class="ok">✓</b>' : ''}</li>`).join('')}</ul>` : ''}
    ${k.mark ? `<div class="muted small">${L('ตรา', 'Mark: ')}${R.MARK_INFO[k.mark].name}: ${R.MARK_INFO[k.mark].desc}</div>` : ''}
    </div>${detailTipHTML(k, on)}
    ${note ? `<div class="muted small">${note}</div>` : ''}`;
}

function buildList(b: Build) {
  const act = activeBonuses(b.skills);
  return `<ol class="build readonly">${b.skills
    .map((k, i) => {
      const t = bonusTotals(b.skills, i, act);
      return `<li class="line-${SKILLS[k.id].line}"><img class="skill-icon" src="${skillIcon(k.id)}" alt=""><div class="sk-text">${skillLine(k, t.on, t.haste, chainDirs(b.skills, i, act))}</div></li>`;
    })
    .join('')}</ol>`;
}

/** Upgrade tooltip header: what changes, old → new (new numbers in green), chip by chip. */
function upDeltaHTML(owned: SkillInstance, v: string) {
  const next = { ...owned, v };
  const a = chipsOf(nodeOf(owned), cdTicks(owned)).map((c) => ({ kw: c.kw, t: chipText(c.text) }));
  const b = chipsOf(nodeOf(next), cdTicks(next)).map((c) => ({ kw: c.kw, t: chipText(c.text) }));
  const used = new Set<number>();
  const lines: string[] = [];
  for (const nb of b) {
    const j = a.findIndex((x, k) => !used.has(k) && x.kw === nb.kw);
    if (j < 0) {
      lines.push(`<li><span class="d-new">＋ ${esc(nb.t)}</span></li>`);
      continue;
    }
    used.add(j);
    if (a[j].t !== nb.t) lines.push(`<li><span class="d-old">${esc(a[j].t)}</span> <i>→</i> <b class="d-new">${esc(nb.t)}</b></li>`);
  }
  a.forEach((x, k) => {
    if (!used.has(k)) lines.push(`<li><s class="d-old">${esc(x.t)}</s></li>`);
  });
  return `${simpleDeltaHTML(owned, v)}<div class="tt-delta info-det"><div class="td-h">▲ ${esc(nodeOf(owned).name)} Lv${lvOf(owned.v)} → <b>${esc(nodeOf(next).name)} Lv${lvOf(v)}</b></div>${
    lines.length ? `<ul>${lines.join('')}</ul>` : `<div class="muted small">${L('ตัวเลขเท่าเดิม แต่ได้ความสามารถใหม่', 'Same numbers, new effect')}</div>`
  }</div>`;
}

function tipFor(key: string): string {
  // any skill at its first level, on any screen (the Knight demo's skills): k:<skill id>
  if (key.startsWith('k:')) return SKILLS[key.slice(2)] ? tipBody({ id: key.slice(2), v: '' }) : '';
  // a skill of a Hero Book build (kept or waiting): b:<hero>:<k|p>:<index>
  if (key.startsWith('b:')) {
    const [, h, w, i] = key.split(':');
    const s = (w === 'p' ? VU.vault?.pending : VU.vault?.saves)?.[h];
    const k = s?.build.skills[Number(i)];
    return s && k ? tipBody(k, '', bonusTotals(s.build.skills, Number(i)).on) : '';
  }
  const r = run;
  if (!r) return '';
  const [kind, n] = [key[0], Number(key.slice(2))];
  if (kind === 'g') {
    const k = r.skills[n];
    return k ? tipBody(k, '', bonusTotals(r.skills, n).on) : '';
  }
  if (kind === 's') {
    const o = r.shop[n];
    if (!o) return '';
    const owned = R.upgradeOf(r, o);
    if (owned) return upDeltaHTML(owned, o.v) + tipBody(
        { ...owned, v: o.v },
        L(
          `อัปเกรดจาก ${nodeOf(owned).name} Lv${lvOf(owned.v)} (ใช้ช่องเดิม และโบนัสเชื่อมต่อเดิม)`,
          `Upgrades ${nodeOf(owned).name} Lv${lvOf(owned.v)} (same slot and same connect bonuses)`,
        ),
      );
    return tipBody({ id: o.id, v: o.v, bonus: o.bonus });
  }
  return '';
}

/** Hero portrait: the chibi as inline SVG (look 0 = the class's designed look), breathing with CSS. Cached. */
const heroSvgs: Record<string, string> = {};
/** Any hero in exactly look `look` (other players' heroes: the leaderboard, Moon Duel's builds). */
function heroArt(id: string, cls = '', look = 0) {
  const k = lookKey(id, look);
  heroSvgs[k] ??= renderChibi(rollLook(id, look));
  return `<span class="hero-art ${cls}" role="img" aria-label="${HEROES_BY_ID[heroType(id)]?.name ?? id}">${heroSvgs[k]}</span>`;
}
/** One of the player's own heroes: its saved town look when it has one, as the arena draws it (combatScene: myLook). */
function myHeroArt(id: string, cls = '', seed = 0) {
  return heroArt(id, cls, myLook(id, seed));
}

function streakText(s: number) {
  if (s >= 2) return L(`ชนะติด ${s}`, `${s} wins in a row`);
  if (s <= -2) return L(`แพ้ติด ${-s}`, `${-s} losses in a row`);
  return '';
}

// ---------- views ----------
/** Where the arena canvas goes on this screen (layout.ts places it). cover = fill and crop (town). */
const stageSlot = (cover = false, cls = '') => `<div class="stage-slot ${cls}"${cover ? ' data-stage="cover"' : ''} aria-hidden="true"></div>`;
/** hero shown in the arena on the hero-pick screen (hover / focus a hero card to preview it) */
let previewHero: string | null = null;
/** hero select: the card flipped open (null = the 3 cards side by side) */
let pickFocus: string | null = null;
/** small screens, a hero open: which of its two windows is shown over the hero (the details or the strengths radar) */
let pickPeek: 'info' | 'stats' | null = null;
/** hero select: the cards were already dealt in (the deal animation plays once per visit) */
let pickDealt = false;
/** the screens of a run: the arena shows the run's mode (render) */
const RUN_VIEWS = new Set<View>(['shop', 'relic', 'fighting', 'result', 'lastchance', 'mark', 'over']);
const runActive = () => !!run && (run.phase === 'shop' || run.phase === 'relic' || run.phase === 'lastchance' || run.phase === 'mark');
/**
 * Where Play (and a tap on the arena) leads: a run in progress where it was left; a finished run whose reward was not
 * asked for yet (the end screen asks for it) to that end screen, so nothing is lost; else the hero pick for the next
 * run. A finished and paid run left open by a reload no longer comes back first: its results stay one tap away (the
 * hero pick's "Last run" button, the arena's window).
 */
/** the last run finished and its end screen was left (a reload): its results stay one tap away on the hero pick */
const lastDone = () => !!run && (run.phase === 'won' || run.phase === 'dead');
const arenaView = (): View =>
  // the Guild's town: the Arena's door is a window over the town (its runs are Hex runs)
  GT.guildTown() ? 'town' :
  runActive() ? phaseView(run!) : run && (run.phase === 'won' || run.phase === 'dead') && !M.claimed(run.id) ? 'over' : 'title';

const arenaAwaited = new Set<() => void>();
/** The arena scene is up. If not (a tap right after the page opened), `then` runs once it is. */
function arenaUp(then: () => void): boolean {
  if (stage.combat) scene = stage.combat;
  if (scene) return true;
  arenaAwaited.add(then);
  if (arenaAwaited.size === 1) {
    // a slow network: say that the tap was heard
    const note = document.createElement('div');
    note.className = 'arena-wait';
    note.setAttribute('role', 'status');
    note.textContent = L('กำลังเปิดสนามประลอง…', 'Opening the Arena…');
    const show = setTimeout(() => document.body.appendChild(note), 200);
    void stage.needCombat().then(() => {
      clearTimeout(show);
      note.remove();
      const fs = [...arenaAwaited];
      arenaAwaited.clear();
      fs.forEach((f) => f());
    });
  }
  return false;
}

// a hero dropped in the Tower's team picker redraws the screen
TU.onTeamChange(() => render());
function render() {
  forgetOpenRow();
  // the shop only while the run is in its shop phase: a relic day, a last chance or a mark is chosen first (a shop
  // shown then would offer buys the run refuses; on chain, a Sprint's day-1 relic)
  if (view === 'shop' && run && runActive() && run.phase !== 'shop') view = phaseView(run);
  if (view !== 'town' && view !== 'profile' && view !== 'leaderboard' && view !== 'towerClimb' && view !== 'demo' && !arenaUp(render)) return;
  // leaving the hero select resets it: the next visit deals the 3 cards again, nothing open
  if (view !== 'title') {
    pickDealt = false;
    pickFocus = null;
    MM.resetMoon();
  }
  if (view !== 'shop') drawerOpen = false;
  scene?.setPodium(view === 'title'); // hero select: the hero stands forward on a platform
  // shop → shop (a buy, a sale, a reroll, a lock...): patch the screen instead of rebuilding it (ui/morph.ts)
  let patch = view === 'shop' && shownView === 'shop' && !!$panel.querySelector(':scope > .shopv');
  // the Guild's town: the same page (or the map) again is patched too, so its motion plays once
  const gt = view === 'town' && GT.guildTown();
  const pageWas = $panel.querySelector<HTMLElement>(':scope > .gp')?.dataset.b ?? null;
  const gtTown = gt && shownView === 'town' && !!$panel.querySelector(':scope > .gt');
  if (view !== shownView) {
    document.body.classList.remove('hdr-open'); // the town's settings overlay folds on a screen change
    if (view === 'town') towerAsked = false; // the Today card counts today's Tower climbs: fresh on every visit
    shownView = view;
    onEnterView(view);
  }
  if (view !== 'replay' && view !== 'replayDone') hexShow = null;
  hexPage?.showPick(view === 'hexRun');
  // the Guild's Tower: the fight stands in its room of the page
  const inRoom = gt && selected === 'tower' && GT.towerStage();
  if (view !== 'towerClimb' && view !== 'demo' && !inRoom) stage.tower?.stop();
  if (view === 'town' && selected === 'tower') void stage.needTower(false);
  stage.show(inRoom ? 'tower' : view === 'town' || view === 'profile' || view === 'leaderboard' ? 'town' : view === 'towerClimb' || view === 'demo' ? 'tower' : 'combat');
  // low run HP: the screen edges glow red in the shop (the fight has its own red vignette)
  const hpFrac = run && runActive() && view === 'shop' ? run.hp / R.startHpOf(run) : 1;
  document.body.classList.toggle('low-hp', hpFrac <= 0.3);
  // the arena's sky and moon follow the mode: a run's own on its screens, on the hero select the mode the moon shows
  const runMode = run && RUN_VIEWS.has(view) ? MM.runModeOf(run) : null;
  const sky = runMode ?? (view === 'title' ? moonMode() : 'classic');
  scene?.setSky(sky === 'hex' ? 'classic' : sky); // the Hex mode has no sky of its own yet
  document.body.classList.toggle('crit', hpFrac <= 0.15);
  const logoEl = document.querySelector<HTMLElement>('header .logo');
  if (logoEl) {
    const busy = view === 'fighting' || view === 'replay';
    logoEl.setAttribute('aria-disabled', String(busy));
    logoEl.title = busy ? '' : L('กลับเมือง', 'Back to town');
    logoEl.setAttribute('aria-label', `Mochi Moon · ${L('กลับเมือง', 'Back to town')}`);
  }
  const html = {
    profile: renderProfile,
    leaderboard: renderLeaderboard,
    town: renderTown,
    title: renderTitle,
    shop: renderShop,
    fighting: renderFighting,
    result: renderResult,
    lastchance: renderLastChance,
    relic: renderRelic,
    mark: renderMark,
    over: renderOver,
    replay: renderFighting,
    replayDone: renderReplayDone,
    towerClimb: renderTowerClimb,
    // the demo draws its own controls over the scene (demoUi.ts)
    // its page lies over everything (src/web/pick)
    hexRun: () => '',
    demo: () => `<div class="demov">${stageSlot(true, 'demo-slot')}</div>`,
  }[view]();
  hideTip();
  // shop → shop: keep each panel's inner scroll (buying or selling must not jump the lists back to the top)
  const keep = view === 'shop' && $panel.querySelector('.shopv') ? [...$panel.querySelectorAll<HTMLElement>('.sv-sec, .sv-side')].map((e) => e.scrollTop) : null;
  // a building's window → the same window: keep its scroll and which folded sections are open (a click inside
  // re-renders the window, which would otherwise jump back to the top and fold everything again)
  const box0 = $panel.querySelector<HTMLElement>('.town-box');
  const boxKeep = box0 ? { b: box0.dataset.b, top: box0.scrollTop, open: [...box0.querySelectorAll('details')].map((d) => d.open) } : null;
  // the town's Today / idle cards keep their scroll through a redraw (the open town refreshes its farm now and then)
  const cardKeep = [...$panel.querySelectorAll<HTMLElement>('.tn-card')].map((e) => [e.className, e.scrollTop] as const);
  const full = (toast ? `<div class="toast">${esc(toast)}</div>` : '') + html + treeHTML() + branchHTML() + BV.buildPopHTML();
  // the patch compares like with like: emoji in the new HTML become icons first, as the live screen's did
  const pageNow = gt ? GT.pageId(selected) : null;
  GT.leavePage($panel, pageNow);
  if (gtTown && pageNow === pageWas && pageNow !== 'hatch' && pageNow !== 'wardrobe') patch = true;
  if (patch) morph($panel, full, iconify);
  else $panel.innerHTML = full;
  toast = '';
  if (gt) GT.afterTown($panel);
  if (keep) $panel.querySelectorAll<HTMLElement>('.sv-sec, .sv-side').forEach((e, k) => (e.scrollTop = keep[k] ?? 0));
  for (const [cls, top] of cardKeep) {
    const c = [...$panel.querySelectorAll<HTMLElement>('.tn-card')].find((e) => e.className === cls);
    if (c) c.scrollTop = top;
  }
  const box1 = $panel.querySelector<HTMLElement>('.town-box');
  if (boxKeep && box1 && box1.dataset.b === boxKeep.b) {
    const ds = box1.querySelectorAll('details');
    if (ds.length === boxKeep.open.length) ds.forEach((d, k) => (d.open = boxKeep.open[k]));
    box1.scrollTop = boxKeep.top;
  }
  markChainWait();
  IC.keepItemCard($panel);
  clearPick($panel);
  if (view === 'town' && selected === 'market') MK.marketAfterRender($panel);
  if (view === 'shop' && run) {
    syncChains($panel, run);
    hudAfterRender($panel, run);
    checkUndo(run); // another action since the buy / sell: its undo is gone
    holdUndo(!!treeOpen); // a skill tree over the shop stops the undo's clock (and hides the toast) until it closes
  } else {
    resetChains();
    dropUndo();
  }
  const fx = afterRender;
  afterRender = null;
  // the coins flying and the rows popping start in the next task: the tap's own task only draws the new shop (they
  // read positions, which made the browser lay the shop out a second time inside the tap)
  if (view === 'shop' && fx) setTimeout(() => view === 'shop' && fx(), 0);
  setView(view);
  if (view === 'shop') {
    mountScout();
    watchMoreBelow();
    bindShopPages();
    sheetInert();
  } else {
    shopPage = 0;
    const hdr = document.querySelector<HTMLElement>('body > header, #app > header');
    if (hdr && hdr.inert !== (view === 'hexRun')) hdr.inert = view === 'hexRun';
  }
  if (view === 'over') overAfterRender();
  else RF.stop();
  if (view === 'profile') {
    // Enter in the name box saves it
    $panel.querySelector<HTMLInputElement>('#pname')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $panel.querySelector<HTMLButtonElement>('[data-a="rename"]')?.click();
    });
  }
  // selected skill (tap on mobile) shows the same colour highlight as hover
  if (view === 'title') {
    const input = document.getElementById('name') as HTMLInputElement | null;
    input?.addEventListener('input', () => store(NAME_KEY, input.value.trim()));
  }
  syncWindows();
}

/**
 * The windows this screen has open, told to the layer stack (ui/layers.ts) after every redraw: it gives each one a
 * history entry (Back closes it), the focus, and Escape. Bottom first.
 */
function syncWindows() {
  const q = (sel: string) => $panel.querySelector<HTMLElement>(sel);
  const list: (Omit<LayerSpec, 'el'> & { el: HTMLElement | null })[] = [];
  const shut = (f: () => void) => () => {
    f();
    render();
  };
  // the opened hero card is not a window (the screen stays in use): Back and Escape fold it, Start keeps the focus
  if (view === 'title' && pickFocus) list.push({ key: 'hero', el: q('.pk-card.focused'), close: () => pickFocusDom(null), modal: false, focus: false });
  if (view === 'title' && pickFocus && pickPeek) list.push({ key: 'hero-peek', el: q('.pk-peek-box'), close: () => pickPeekDom(null), modal: false, focus: false });
  if (view === 'town' && GT.guildTown()) {
    if (selected) list.push({ key: `place:${selected}`, el: q('.gp'), close: shut(() => { if (SL.mayClose() && !GT.pageBack()) selected = null; }) });
    const over = GT.overKey();
    if (over) list.push({ key: over, el: q('.gt-show, .kn-talk'), close: shut(() => { const go = GT.overNext(); if (go) selected = go; }) });
  } else if (view === 'town' && (selected || restoreOpen))
    list.push({ key: `town:${selected ?? 'restore'}`, el: q('.town-modal'), close: shut(() => { selected = null; restoreOpen = false; }) });
  if (confirmConcede) list.push({ key: 'concede', el: q('.concede-box'), close: shut(() => (confirmConcede = false)), modal: false });
  if (treeOpen) list.push({ key: 'tree', el: q('.modal[data-a="treeClose"]'), close: shut(() => (treeOpen = null)) });
  if (branchOpen !== null) list.push({ key: 'branch', el: q('.bp-modal'), close: shut(() => (branchOpen = null)) });
  syncLayers(list.filter((l): l is LayerSpec => !!l.el));
}

/**
 * The browser's Back with no window open: every screen but the town goes back to the town, like the header logo.
 * Nothing is lost: the run is saved after every action and Play resumes it. A fight's result is saved before it
 * plays, so Back there skips to the result instead of leaving a fight that would pull the player back when it ends.
 */
function backScreen() {
  // the guided tutorial keeps the screen its step is on (its steps are tied to the screen). In the town it holds no
  // history entry on purpose: Back in the town always leaves the page, tutorial or not (never trap the player)
  if (view === 'town' || launching || document.querySelector('.gd-root')) return;
  if (view === 'fighting' || view === 'replay') return void scene.skip();
  // a fight (or a chain action) was asked for and its answer is on its way: stay, or the answer would pull the player
  // back from the town into the fight
  if (busy) return;
  // a finished run stays (the logo drops it): its end screen is still one tap on Play away after a stray Back
  treeOpen = null;
  branchOpen = null;
  confirmConcede = false;
  hideTip();
  farmAsked = false; // fresh farm numbers on every visit
  selected = null;
  if (duelOut) [duelOut, replay] = [null, null]; // Back from a duel's result: the town
  view = 'town';
  render();
}

/** the farm is fetched once per town visit (a failed fetch is not retried in a loop) */
let farmAsked = false;
/** when the town last fetched the farm (the open town refreshes it now and then) */
let farmFetchedAt = 0;
/** v5.1 account store asked for (the Hero Hall and the run-end receipt show it) */
let vaultAsked = false;
/** v5.1 Tower page asked for (fresh floors and climbs left each visit) */
let towerAsked = false;
/** v5.1 prototype market asked for (fresh prices each visit) */
let marketAsked = false;
/** chain mode: a closed Market asked the store again once (marketOpen comes from the chain's market shards) */
let marketRecheck = false;
/** the store and the farm answered at least once (or failed): the hero pick stops waiting for them */
let vaultTried = false;
let farmTried = false;
/** a store request is on its way (after a run the store is asked again: the pick waits for the fresh one) */
let vaultLoading = false;
const askVault = (when: View[]) => {
  if (vaultAsked) return;
  vaultAsked = true;
  vaultLoading = true;
  void VU.loadVault(() => {
    vaultLoading = false;
    vaultTried = true; // answered or failed: no automatic retry (a failed store leaves the usual hero offer)
    // the hero pick too: its offer may change once the store is known (the first-runs guarantee)
    if (when.includes(view) || view === 'title') render();
    resumeReplay();
  });
};
/** arena mode picked on the hero-pick screen (remembered): casual is free, ranked costs a ticket */
let pickMode: 'casual' | 'ranked' = fetchStore('mochi.mode') === 'ranked' ? 'ranked' : 'casual';
/** the kind of Casual run chosen at the hero pick (sim v23, src/sim/rules.ts): the 10-win Classic, or the 5-win Moon Sprint. Remembered; Play again keeps it. Until the player chooses, the Sprint is chosen (owner, 2026-12-08: the short run is the easier one to start). */
const RULES_KEY = 'mochi.rules';
let pickRules: RulesId = fetchStore(RULES_KEY) === 'classic' ? 'classic' : 'sprint';
/** the Hex mode was chosen (stored under RULES_KEY as 'hex'); it needs a server that has it open (vault.pickOpen) */
let pickHex = (fetchStore(RULES_KEY) ?? 'hex') === 'hex'; // while the test is open it is also what a player who has not chosen gets
const hexPossible = () => !chainOn() && !!VU.vault?.pickOpen && sprintPossible();
const hexOn = () => pickMode === 'casual' && pickHex && hexPossible();
/** a Sprint can start here: Casual only (on chain too: begin_sprint), never the guided first run (its steps are written for Classic) */
const sprintPossible = () => !seedPick && !tutorialFight && !document.querySelector('.gd-root');
const sprintOk = () => pickMode === 'casual' && sprintPossible();
/** the rules the next run starts with */
const startRules = (): RulesId => (sprintOk() && !hexOn() ? pickRules : 'classic');
/** the arena mode the moon shows on the hero select: Ranked, or the Casual run's size (Sprint / Classic) */
const moonMode = (): MM.MoonMode => (runActive() ? MM.runModeOf(run!) : pickMode === 'ranked' ? 'ranked' : hexOn() ? 'hex' : startRules());
/** a mode picked on the moon: Ranked or Casual, and the Casual run's size; a new mode deals new heroes */
function setMoonMode(m: MM.MoonMode) {
  if (m === moonMode()) return;
  pickMode = m === 'ranked' ? 'ranked' : 'casual';
  store('mochi.mode', pickMode);
  if (m !== 'ranked' && sprintPossible()) {
    pickHex = m === 'hex';
    if (m !== 'hex') pickRules = m;
    store(RULES_KEY, m);
  }
  // a Ranked offer shown earlier may have been used in another tab: check it again (same offer = no re-render)
  if (pickMode === 'ranked' && rankedSeed !== null && rankedAsk !== 'loading') askRankedOffer();
  pickDealt = false;
  pickFocus = null;
}
const moonName = MM.modeName;
const moonMeta = (m: MM.MoonMode) =>
  m === 'ranked'
    ? L(`ชนะ ${RULES.classic.winTarget} · ตั๋ว ${FU.rankedTickets()} ใบ`, `${RULES.classic.winTarget} wins · ${FU.rankedTickets()} tickets`)
    : m === 'hex'
      ? L(`ชนะ ${RULES.classic.winTarget} · เลือกแล้ววาง`, `${RULES.classic.winTarget} wins · pick and place`)
    : L(`ชนะ ${RULES[m].winTarget} · ~${DS.runMinutes(m, DS.dayMinutes())} นาที`, `${RULES[m].winTarget} wins · ~${DS.runMinutes(m, DS.dayMinutes())} min`);
/** the modes the player can pick here, in order: Sprint only where a Sprint can start (as moonCards) */
const moonModes = (): MM.MoonMode[] => [...(hexPossible() ? ['hex' as const] : []), ...(sprintPossible() ? ['sprint' as const] : []), 'classic', 'ranked'];
/** the cards on the moon: Sprint only where a Sprint can start (off chain, not the guided first run) */
function moonCards(): MM.ModeCard[] {
  const casual = L('ทั่วไป', 'Casual');
  const cards: MM.ModeCard[] = [];
  if (hexPossible()) cards.push({ id: 'hex', tag: L('ทดลอง', 'Test'), name: moonName('hex'), meta: moonMeta('hex'), desc: L('เลือก skill 3 ใบต่อรอบ วางให้เกิด Combo · ยังไม่ให้รางวัล', 'Pick 3 skills a round, place them to make Combos · no rewards yet') });
  if (sprintPossible()) cards.push({ id: 'sprint', tag: casual, name: moonName('sprint'), meta: moonMeta('sprint'), desc: L('ฟรี เล่นได้ไม่จำกัด · ได้ของวิเศษตั้งแต่วันแรก', 'Free, unlimited · a relic on day 1') });
  cards.push({ id: 'classic', tag: casual, name: moonName('classic'), meta: moonMeta('classic'), desc: L('ฟรี เล่นได้ไม่จำกัด · ผงดาวครึ่งเดียว', 'Free, unlimited · half stardust'), extraHTML: sprintPossible() ? `<small class="amm-note">${DS.classicOnlyText()}</small>` : '' });
  cards.push({ id: 'ranked', tag: L('ซีซัน', 'Season'), name: moonName('ranked'), meta: moonMeta('ranked'), desc: L('ใช้ตั๋ว 1 ใบ · ชนะ 7+ ได้ตั๋วคืน · ขึ้นกระดานผู้นำ', '1 ticket · 7+ wins refunds it · leaderboard and prizes'), extraHTML: RU.pointsStripHTML(RU.cachedRank()?.mult ?? null, RU.cachedRank()) });
  return cards;
}
/** the town's rank pill: tier and Moon Points, one tap to the leaderboard (asks the server once a minute at most) */
let rankAsked = 0;
function rankPillHTML() {
  // Moon Points are the server game's (its rating): chain mode shows the plain leaderboard button
  if (chainOn()) return `<button class="rk-hudbtn" data-a="leaderboard" aria-label="${L('กระดานผู้นำ', 'Leaderboard')}">${icon('trophy')}<b>${L('กระดานผู้นำ', 'Leaderboard')}</b></button>`;
  if (Date.now() - rankAsked > 60_000) {
    rankAsked = Date.now();
    void RU.loadRank(M.playerId()).then((r) => {
      if (r && view === 'town') render();
    });
  }
  const r = RU.cachedRank();
  return `<button class="rk-hudbtn" data-a="leaderboard" aria-label="${L('กระดานผู้นำ', 'Leaderboard')}">${icon('trophy')}${
    r && r.pts !== null ? `${RU.moonDot(r.tier, 16)}<b>${esc(RU.tierText(r.tier, r.step))}</b><small>${RU.pts(r.pts)}</small>` : `<b>${L('กระดานผู้นำ', 'Leaderboard')}</b>`
  }</button>`;
}

const townSlotHTML = `<div class="stage-slot town-slot bleed" data-stage="cover" data-pan aria-hidden="true"></div>`;
// the game under it sleeps while a build is looked at in full: a fight waits, and the galaxy has the frames to itself
let paused = false;
setInspectHooks({
  open: () => {
    hideTip();
    paused = stage.town.game.loop.running;
    if (paused) stage.town.game.loop.sleep();
  },
  close: () => {
    if (paused) stage.town.game.loop.wake(true);
    paused = false;
  },
});
GT.setGuildHooks({
  art: (t, wear) => {
    if (!wear) return myHeroArt(t, 'small');
    const k = `${t}:${JSON.stringify(wear)}`;
    return `<span class="hero-art small" role="img" aria-label="${esc(HEROES_BY_ID[t].name)}">${(heroSvgs[k] ??= renderChibi(wearLook(t, wear)))}</span>`;
  },
  render: () => view === 'town' && render(),
  tower: () => stage.needTower(),
  startRun: (key) => {
    selected = null;
    if (!key) return openHex();
    // the run knows hero types only: until it ends, the type wears what this hero wears (the server's farm view says so too)
    const type = heroType(key);
    setMyWear({ ...FU.farm?.wear, [type]: FU.farm?.wear[key] ?? {} });
    openHex(type, myLook(type, 0), key);
  },
});
/** The Guild's town (features/guild): the map, and each place as a full page. */
function renderGuildTown() {
  if (selected && GT.sayLocked(selected)) selected = null;
  stage.town.setGuildTown(true, GT.locks(), selected ? null : GT.goalPlace());
  let page = selected ? GT.pageOf(selected) : null;
  if (selected === 'hatch') page = GT.oldPage('hatch', RM.hatcheryHTML());
  if (selected === 'wardrobe') {
    if (popped !== 'wardrobe') void RM.wardrobeAction('enter');
    page = GT.oldPage('wardrobe', RM.wardrobeHTML());
  }
  popped = selected;
  if (GT.roster?.showcase)
    SL.startSpotlight({
      spot: () => (view === 'town' ? GT.nextSpot() : null),
      tapped: GT.spotTapped,
      rect: (id) => {
        const v = stageView();
        // with its name below it
        const r = stage.town.worldRect(id);
        return v && r ? new DOMRect(v.clipX + v.left + r.x * v.s, v.clipY + v.top + r.y * v.s, r.w * v.s, (r.h + 14) * v.s) : null;
      },
      pan: (id) => {
        const r = stage.town.worldRect(id);
        if (r) panToWorld(r.x + r.w / 2, r.y + r.h / 2);
      },
    });
  return GT.townHTML(townSlotHTML, page ?? '');
}

function renderTown() {
  stage.town.setSelected(selected);
  stage.town.setFarm(FU.farm, FU.canUnlockAny() && !GT.guildTown());
  if (!farmAsked) {
    farmAsked = true;
    farmFetchedAt = Date.now();
    void FU.loadFarm(() => {
      if (view === 'town') render();
      resumeReplay();
    });
  }
  if (GT.guildTown()) return renderGuildTown();
  stage.town.setGuildTown(false);
  const b = selected ? BUILDING_BY_ID[selected] : null;
  let detail = '';
  if (b) {
    // the Tower has its own header (towerUI.ts), so its one-line description would only repeat it
    // the Tower has its own header; the Hero Hall opens on its heroes (owner 2026-12-03: what you have, at once)
    let body = b.id === 'tower' || b.id === 'hall' ? '' : `<p>${b.desc}</p>`;
    if (b.id === 'lumber' || b.id === 'mine' || b.id === 'shrine') body += FU.landmarkHTML(b.id, (h) => myHeroArt(h, 'small'));
    if (b.id === 'arena') {
      body += FU.arenaGateHTML();
      if (runActive()) {
        const r = run!;
        body += L(
          `<p>รอบที่เล่นค้างไว้: <b>${HEROES_BY_ID[r.hero].name}</b> · วันที่ ${r.day} · ชนะ ${r.wins}/${R.winTargetOf(r)} · เลือด ${r.hp}/${R.startHpOf(r)}</p>`,
          `<p>Run in progress: <b>${HEROES_BY_ID[r.hero].name}</b> · day ${r.day} · wins ${r.wins}/${R.winTargetOf(r)} · HP ${r.hp}/${R.startHpOf(r)}</p>`,
        );
        body += `<p class="muted day-size">${DS.sizeText(DS.dayMinutes())} · ${L('หยุดหลังไฟต์ไหนก็ได้', 'stop after any fight')}</p>`;
      }
      // a finished run whose end screen was closed (reload / tab closed) keeps its results one tap away
      const done = run && (run.phase === 'won' || run.phase === 'dead');
      body += `<div class="actions"><button class="primary" data-a="enterArena"${runActive() ? ' data-daycard="arena"' : ''} data-key="Enter">${runActive() ? L('เล่นต่อ', 'Continue') : L('เข้าสนามประลอง', 'Enter the Arena')}</button>${
        done ? `<button data-a="lastResults">${L('ผลรอบล่าสุด', 'Last run results')}</button>` : ''
      }<button data-a="leaderboard">${icon('trophy')} ${L('กระดานผู้นำ', 'Leaderboard')}</button></div>`;
    } else if (b.id === 'board') {
      // the town feed: the server's news, or in chain mode the season Monument's (lucky finds, moonlit heroes)
      body += FU.feedHTML() + FU.monumentHTML();
      body += `<div class="actions"><button class="primary" data-a="leaderboard">${L('🏆 กระดานผู้นำ', '🏆 Leaderboard')}</button><button data-a="profile">${L('โปรไฟล์และประวัติ', 'Profile and history')}</button></div>`;
    } else if (b.id === 'tower') {
      askVault(['town']);
      if (!towerAsked) {
        towerAsked = true;
        void TU.loadTower(() => {
          if (view === 'town') render();
        });
      }
      body += TU.towerHTML();
    } else if (b.id === 'market' && !VU.vault?.marketOpen) {
      // chain mode: the store may have been read before the wallet connected (the market's shards unknown then):
      // asked again once, and the window turns into the Market if its shards exist
      if (chainOn() && !marketRecheck) {
        marketRecheck = true;
        void VU.loadVault(() => {
          if (view === 'town') render();
        });
      }
      body = `<p>${L('ตลาดจะเปิดภายหลัง', 'The Market opens later.')}</p>`;
    } else if (b.id === 'market') {
      if (!marketAsked) {
        marketAsked = true;
        void MK.loadMarket(() => {
          if (view === 'town') render();
        });
      }
      body += MK.marketHTML();
    } else if (b.id === 'hall') {
      askVault(['town']);
      // what you have first (owner 2026-12-03), then the Seals, the profile and finds
      body += FU.hallFarmHTML(VU.vault?.saves ?? {}, (h) => myHeroArt(h, 'small')) + VU.hallVaultHTML();
      body += `<div class="actions"><button class="primary" data-a="profile">${L('โปรไฟล์และประวัติของฉัน', 'My profile and history')}</button><button data-a="leaderboard">${icon('trophy')} ${L('กระดานผู้นำ', 'Leaderboard')}</button></div>`;
      body += FU.findsHTML();
      body += `<p class="muted">${L(
        `ฮีโร่ทั้งหมด ${HEROES.length} ตัว · แต่ละรอบสุ่มให้เลือก ${R.HERO_CHOICES} ตัวจากคนละสาย`,
        `${HEROES.length} heroes · each run offers ${R.HERO_CHOICES} at random, from different styles`,
      )}</p><div class="heroes">${HEROES.map(
        (h) => `<div class="card line-${h.line}">${myHeroArt(h.id, 'small')}<div class="nm">${h.name}</div><div class="tag">${lineLabel(h.line)}</div>
          <div class="desc"><b>${L('วิธีเล่น:', 'Play style:')}</b> ${h.style}</div>
          <div class="desc"><b>${L('ความสามารถ:', 'Passive:')}</b> ${h.passive}</div>
          <div class="desc">${ultHTML(h)}</div>
          <div class="desc muted">${L('skill เฉพาะ:', 'Unique skill:')} <b>${SKILLS[h.unique].name}</b> ${treeBtn(h.unique, null, null)} ${chipsHTML({ id: h.unique, v: '' })}</div></div>`,
      ).join('')}</div>`;
    } else if (b.id === 'hatch') {
      body += RM.hatcheryHTML();
    } else if (b.id === 'wardrobe') {
      if (popped !== 'wardrobe') void RM.wardrobeAction('enter');
      body += RM.wardrobeHTML();
    } else if (b.future) {
      body += `<p class="muted">${L('เร็วๆ นี้:', 'Coming soon:')} ${b.future}</p>`;
    }
    // v0.0.1 UI cleanup: a building's details open in a window over the map (the left panel is gone)
    const pop = popped !== b.id;
    popped = b.id;
    const wide = b.id === 'tower' || b.id === 'wardrobe' ? ' town-box-wide' : '';
    detail = `<div class="modal town-modal${pop ? ' pop' : ''}" data-a="townClose" role="dialog" aria-modal="true" aria-label="${esc(b.name)}">
      <div class="town-box bcard${wide}" data-b="${b.id === 'tower' ? TU.towerPage() : b.id}"><div class="town-box-h"><h3>${b.name}${b.open ? '' : ` <span class="mark">${L('เร็วๆ นี้', 'soon')}</span>`}</h3>
      <button class="ghost small" data-a="townClose" data-key="Escape">${L('ปิด ✕', 'Close ✕')}</button></div>${body}</div></div>`;
  }
  if (!b) popped = null;
  // "While you were away" and the Moon Duel row: the server's saved builds and fights, or in chain mode the pool's
  // ghosts and the program's `duel` (chain/socialChain.ts), once the wallet is connected
  if (!chainOn() || chainConn === 'ready') {
    // "While you were away": what the saved builds did (asked at most once a minute; the card is inside Today)
    DC.loadDefense(() => {
      if (view === 'town') render();
    });
    // the Moon Duel row (asked at most once a minute; hidden before the first run)
    DU.loadDuel(() => {
      if (view === 'town') render();
    });
  }
  if (!chainOn()) {
    // today's Daily Event (asked once, and again when the game day turns; chain mode draws it from the day itself)
    DE.loadEvent(() => {
      if (view === 'town' || view === 'title') render();
    });
  }
  // the Moon Gift row (the daily reward; asked at most once a minute, at once when the day turned; chain mode reads
  // the wallet's Profile once the wallet is connected)
  if (!chainOn() || chainConn === 'ready')
    DG.loadDaily(() => {
      if (view === 'town') render();
    });
  if (!vaultAsked) askVault(['town']); // the first-steps card reads the store (the first Seal)
  // the Today card counts the Tower's climbs left (chain mode: once the wallet is connected, like the Moon Gift; asked
  // before, the read failed and the Tower window said "Cannot reach the server" until Retry, 2026-12-21)
  if (!towerAsked && (!chainOn() || chainConn === 'ready')) {
    towerAsked = true;
    void TU.loadTower(() => {
      if (view === 'town') render();
    });
  }
  // the map fills the screen and crops (drag to see the rest); the HUD, cards and navigation sit around and over it
  // the First steps card, then the town's first week (5 goals) in its place once they are done (server game: the
  // week reads the Moon Gift)
  if (!chainOn()) FW.weekOpen(FS.stepsDone());
  const steps = FS.firstStepsHTML() || (chainOn() ? '' : FW.firstWeekHTML());
  if (!chainOn() && FU.farm) {
    const gift = FW.welcomeGiftNote();
    if (gift) DS.pageToast(gift);
  }
  // a sideways phone keeps both folded (an open card there reaches down over the zoom buttons)
  // (a town that could not load opens Today too: its Retry is there)
  const tab = wideTown() && !townTabPicked ? ((steps || FU.farmLoadFailed()) && !shortTown() ? 'today' : null) : townTab;
  const autoTab = wideTown() && !townTabPicked && tab === 'today';
  // "Welcome back" (features/town/welcomeBack.ts): after a long enough time away, once the farm of this session is in
  // and nothing else holds the screen (a window, a new player's first steps)
  // (and today's Moon Gift, which it lists, unless the server has not answered for a few seconds)
  // the first week done: its moment, once (after "Welcome back", never over another window)
  if (!chainOn()) FW.maybeWeekDone(!!selected || restoreOpen || DG.giftOpen() || WB.welcomeOpen());
  if (!chainOn()) WB.maybeOpen(FU.farmGotAt() >= (sessionAway()?.at ?? Infinity) && (!!DG.daily() || Date.now() - FU.farmGotAt() > 4000), !!selected || restoreOpen || DG.giftOpen() || FS.beforeFirstRun());
  return TH.townScreenHTML(
    { heroArt: (h) => myHeroArt(h, 'small'), running: runActive(), runDay: townRunDay(), marketOpen: !!VU.vault?.marketOpen, tab, autoTab, todayOpen, restoreOpen, steps, away: FS.beforeFirstRun() ? '' : DC.defenseCardHTML(!!DU.duel()?.builds.length), duel: FS.beforeFirstRun() ? null : DU.duelRowHTML({ heroArt: (h) => heroArt(h, 'tiny'), running: runActive() }), rank: rankPillHTML(), again: townAgain(), gift: DG.giftRow(), giftDot: DG.giftWaiting(), event: FS.beforeFirstRun() ? '' : DE.eventCardHTML('town') },
    townSlotHTML,
    detail + DG.giftModalHTML() + (chainOn() ? '' : WB.welcomeHTML() + FW.weekDoneHTML()),
  );
}

/** The day of an open run that waits for the player: a last chance or a mark still to place belongs to the day after the lost fight. */
const waitingDay = (r: R.RunState) => (r.phase === 'lastchance' || r.phase === 'mark' ? r.day + 1 : r.day);
/** The open run as the town says it (Today's first row, the Play button): which day waits and how long a day takes. */
function townRunDay(): TH.TownHudCtx['runDay'] {
  if (!runActive()) return null;
  const r = run!;
  return { day: waitingDay(r), wins: r.wins, target: R.winTargetOf(r), mins: DS.dayMinutes(), hero: HEROES_BY_ID[r.hero]?.name ?? '', art: myHeroArt(r.hero, 'tiny') };
}

/**
 * The town's "play again" shortcut beside Play: only when no run is open (a finished run whose results were not seen
 * yet goes to its results first), a run was finished in this browser, and one tap can really start the same hero
 * (else Play's hero pick is the way, and a new player's town stays as it is).
 */
function townAgain(): TH.TownHudCtx['again'] {
  if (run || chainOn()) return null;
  const plan = replayNow();
  if (plan?.go !== 'start') return null;
  return { art: myHeroArt(plan.hero, 'tiny'), hero: HEROES_BY_ID[plan.hero].name, label: plan.label, note: plan.note };
}

/**
 * The seed of the coming run, which decides the heroes offered. Casual: rolled here. Ranked: the one the server issued
 * this player (asked for once; null until it arrives or when the server cannot be reached).
 */
function offerSeed(): number | null {
  if (pickMode !== 'ranked') {
    // the guided tutorial picks the seed from the offer this player really gets; that offer changes when the farm
    // or the store arrives (usable heroes, the first-runs guarantee), so the pick is made again for the new one
    if (seedPick && !chainOn()) {
      const usable = FU.usablePool() ?? undefined;
      const need = sealNeed();
      const key = `${usable?.join() ?? '*'}:${need?.join() ?? '-'}`;
      if (nextSeed === null || key !== seedPickKey) {
        seedPickKey = key;
        nextSeed = seedPick((s) => R.offerFor('casual', s, usable, need));
      }
    }
    return (nextSeed ??= randSeed());
  }
  if (rankedSeed === null && rankedAsk === 'idle') askRankedOffer();
  return rankedSeed;
}
/** ask the server for this player's Ranked offer (also to refresh one shown earlier: another tab may have used it) */
function askRankedOffer() {
  const gen = ++rankedGen;
  rankedAsk = 'loading';
  const show = () => (view === 'title' || view === 'over' || (view === 'town' && !selected)) && !launching && render();
  void api.rankedOffer(M.playerId()).then(
    (o) => {
      if (gen !== rankedGen) return;
      const changed = o.seed !== rankedSeed;
      rankedSeed = o.seed;
      rankedAsk = 'idle';
      if (changed) show();
    },
    () => {
      if (gen !== rankedGen) return;
      rankedAsk = 'error';
      if (rankedSeed === null) show();
    },
  );
}
/** on chain the town (tickets, stardust, eggs) and the store change with each run start / finish: read them again now,
 *  so the hero screen never shows a ticket that was already spent */
function chainTownChanged() {
  farmAsked = false;
  vaultAsked = false;
  void FU.loadFarm(() => render());
}
/** the wallet's stardust just before finish_run paid this run (the end page may open before or after the town is read again) */
let chainDustBefore: { run: string; dust: number } | null = null;
/** the finish_run of a run that just ended on chain, then the town read again */
function chainFinishUi() {
  chainDustBefore = run && FU.farm ? { run: run.id, dust: FU.farm.stardust } : null;
  void C.chainFinish(playerName()).then(chainTownChanged, (e) => { toast = (e as Error).message; render(); });
}
/** the Ranked offer was used up or refused: forget it and drop any answer still on its way */
function dropRankedOffer() {
  rankedSeed = null;
  rankedAsk = 'idle';
  rankedGen++;
}
/** the heroes offered for the next run: from its seed off chain (none while the Ranked offer is on its way), from the chain's randomness on chain */
/**
 * The offer for a seed, worked out again only when what it is made of changes (mode, seed, the usable heroes, the
 * first-runs guarantee): every data load redraws the pick, so the start always checks the offer the player saw.
 */
let shownOffer: { key: string; heroes: string[] } | null = null;
function offerOf(seed: number | null): string[] {
  if (seed === null) return [];
  const usable = FU.usablePool() ?? undefined;
  const need = sealNeed();
  const key = `${pickMode}:${seed}:${usable?.join() ?? '*'}:${need?.join() ?? '-'}`;
  if (shownOffer?.key === key) return shownOffer.heroes;
  shownOffer = { key, heroes: R.offerFor(pickMode, seed, usable, need) };
  if (pickFocus && !shownOffer.heroes.includes(pickFocus)) pickFocus = null;
  return shownOffer.heroes;
}
/**
 * owner 2026-12-03: a new player's first Casual runs always offer an owned hero with no Seal on yet (sim/run.ts
 * offerFor). Only this account's Casual runs count (the server's count: a Ranked run never gets the guarantee, so it
 * must not use it up; no other player's runs in the same browser). Off chain only:
 * on chain the program draws the offer from its own randomness and checks the pick, so the game cannot change it.
 */
function sealNeed(): string[] | undefined {
  if (!FU.farm || !VU.vault || (VU.vault.casualRuns ?? 0) >= R.GUARANTEE_RUNS) return undefined;
  const seals = VU.vault?.seals ?? [];
  return FU.farm.owned.filter((h) => !seals.some((s) => s.on === h));
}
/**
 * Chain mode: the seed of the guided first run (begin_guided), picked by the guide (seedPick) against the offer the
 * program will make from it (run.rs hero_choices_from = run.ts offerFor('casual', seed, usable): no first-runs
 * guarantee on chain). Only for a Casual Classic draw while the guide is on; undefined otherwise.
 */
function chainGuidedSeed(): number | undefined {
  if (!seedPick || pickMode !== 'casual' || startRules() !== 'classic') return undefined;
  const usable = FU.usablePool() ?? undefined;
  const key = `chain:${usable?.join() ?? '*'}`;
  if (nextSeed === null || key !== seedPickKey) {
    seedPickKey = key;
    nextSeed = seedPick((s) => R.offerFor('casual', s, usable));
  }
  return nextSeed;
}
function heroOffer(): string[] {
  if (!chainOn()) return offerOf(offerSeed());
  // a paid Ranked offer stays on screen until a hero is picked; a free Casual one gives way when Ranked is drawn
  if (chainChoices && chainChoiceMode === 'ranked') pickMode = 'ranked';
  // (a waiting Casual offer must not block the Ranked draw the player asked for: chainBeginRun drops it first)
  // a Casual offer of the other rules (Classic / Moon Sprint) is not this one: a new one is drawn (drop_pick is free)
  const rulesOff = () => pickMode === 'casual' && chainChoiceMode === 'casual' && chainChoiceRules !== startRules();
  if (chainChoices && (chainChoiceMode !== pickMode || rulesOff()) && !(pickMode === 'ranked' && chainRankedAsk)) {
    if (!rulesOff() || chainStarting) return [];
  }
  const want = pickMode === 'casual' || (chainRankedAsk && !FU.outOfRuns());
  // after a failed draw, wait before the next automatic one: every render calls this, and an error renders
  const resting = Date.now() < chainOfferRetryAt;
  // the guide began: a plain Casual offer already drawn gives way to the guided run (asked once a page)
  const guided = chainGuidedSeed();
  const guideRedraw = guided !== undefined && !chainGuideAsked && !chainChoiceGuided;
  if ((!chainChoices || chainChoiceMode !== pickMode || rulesOff() || guideRedraw) && want && chainConn === 'ready' && !chainStarting && !resting && !runActive()) {
    chainStarting = true;
    const mode = pickMode;
    if (guided !== undefined) chainGuideAsked = true;
    void C.chainBeginRun(mode, startRules(), guided).then(
      (c) => {
        chainChoices = c.choices; chainPreview = c.preview; chainLook = c.lookSeed; chainChoiceMode = c.mode; chainChoiceRules = c.rules; chainChoiceGuided = c.guided;
        chainStarting = false; chainRankedAsk = false; pickDealt = false;
        chainTownChanged();
        render();
      },
      (e) => {
        chainStarting = false; chainRankedAsk = false; toast = (e as Error).message;
        chainOfferRetryAt = Date.now() + 30_000;
        // a Ranked draw may have dropped the Casual offer (drop_pick) before it failed: that offer is gone on chain
        if (chainChoiceMode === 'casual' && mode === 'ranked') chainChoices = null;
        chainTownChanged();
        render();
      },
    );
  }
  return chainChoiceMode === pickMode && !rulesOff() ? chainChoices ?? [] : [];
}
/**
 * The day-1 shop of an offered hero, card bonuses included: shown before the pick (intended gameplay information).
 * Offline it is rolled from the next run's seed; on chain the program publishes it with the hero choices.
 */
function day1Shop(id: string): (R.Offer | null)[] {
  if (chainOn()) return chainPreview?.[id] ?? [];
  const seed = offerSeed();
  return seed === null ? [] : R.newRun(id, seed, 'preview', undefined, undefined, startEvent(pickMode)).shop;
}
/**
 * The Daily Event (features/event/dailyEvent.ts) a new run of this mode plays under: today's, for a Casual or Sprint
 * run off chain. Never Ranked (arena equality), never chain mode (the program plays the plain fight), never the guided
 * first run. The run keeps it to its end; its first fight tells the server, which checks it is today's.
 */
function startEvent(mode: RP.ArenaMode): DailyEvent | null {
  // chain mode: the program fixes the event at begin_casual / begin_sprint from the game day (events.rs, same rule)
  return mode === 'casual' && !hexOn() && !seedPick && (chainOn() || !FS.beforeFirstRun()) ? DE.todayEvent() : null;
}
function day1HTML(id: string) {
  const shop = day1Shop(id).filter((o): o is R.Offer => !!o);
  if (!shop.length) return '';
  // always visible (Simple and Detail mode): effect + what it connects to, e.g. "+1⚔ next to Gust"
  const bon = (b: Bonus) => `<span class="d1-bonus">${esc(bonusShort(b, 1))} ${L('ติดกับ', 'next to')} ${esc(targetWords(b.t))}</span>`;
  const row = (o: R.Offer) => `<span class="d1-card"><img class="skill-icon" src="${skillIcon(o.id)}" alt=""><b>${esc(nodeOf({ id: o.id, v: o.v }).name)}</b>${(o.bonus ?? []).map(bon).join('')}</span>`;
  return `<span class="hero-day1"><small class="muted">${L('ร้านวันแรก (โบนัสต่อสาย)', 'Day-1 shop (connect bonuses)')}</small>${shop.map(row).join('')}</span>`;
}
/** cosmetic look of an offered hero = the look its run will have (on chain: from the run's published cosmetic seed) */
const offerLook = (id: string) => {
  if (chainOn()) return chainLook ? R.lookFor(chainLook, id) : 0;
  const seed = offerSeed();
  return seed === null ? 0 : R.lookFor(seed, id);
};
/** the look a hero card on the pick screen shows: the arena's preview must use the same one */
const pickLook = (id: string) => (chainOn() || (pickMode === 'ranked' ? rankedSeed : nextSeed) != null ? offerLook(id) : 0);

function renderTitle() {
  if (!runActive() && !RU.cachedRank() && Date.now() - rankAsked > 60_000) {
    rankAsked = Date.now();
    void RU.loadRank(M.playerId()).then((r) => {
      if (r && view === 'title') render();
    });
  }
  if (!vaultAsked) askVault(['title']); // the first-runs offer guarantee reads the store
  if (hexOn()) askHexRun();
  const hexWaits = hexOn() && !runActive() ? hexSaved : null;
  const offered = runActive() || hexWaits ? [] : heroOffer().map((id) => HEROES_BY_ID[id]);
  // arena modes (farm): Casual is free, Ranked costs a ticket; the moon above the heroes picks one (modeMoon.ts)
  const noRuns = !runActive() && pickMode === 'ranked' && FU.outOfRuns();
  const mode = moonMode();
  const shown = runActive() ? rulesOf(run) : RULES[startRules()];
  const look = pickLook;
  // the arena fills the screen; 3 cards are dealt over it. Tap one → it flips to its details and slides aside while
  // that hero steps onto a platform in the arena, the radar slides in on the left and Start waits under the hero.
  // Focus / back are DOM class swaps (pickFocusDom), so the motion is never cut by a re-render; pickFocus only
  // restores the state if something else re-renders the page (a language switch, the info-mode toggle).
  if (pickFocus && !offered.some((h) => h.id === pickFocus)) pickFocus = null;
  pickPeek = null; // a re-render (a language switch) draws the hero with its window closed
  const deal = !pickDealt && !!offered.length;
  if (offered.length) pickDealt = true; // a Ranked offer still on its way deals its cards when it arrives
  if (scene) scene.idle(runActive() ? run!.hero : hexWaits ? hexWaits.hero : pickFocus, runActive() ? R.lookOf(run!) : hexWaits ? hexWaits.look : pickFocus ? look(pickFocus) : 0);
  const resume = runActive()
    ? `<button class="primary" data-a="resume" data-key="Enter">${L(
        `เล่นต่อ: ${HEROES_BY_ID[run!.hero].name} วันที่ ${run!.day} (ชนะ ${run!.wins})`,
        `Continue: ${HEROES_BY_ID[run!.hero].name}, day ${run!.day} (${RC.nWins(run!.wins)})`,
      )}</button>`
    : hexWaits
      ? `<button class="primary" data-a="hexGo" data-key="Enter">${L(`เล่นต่อ: ${HEROES_BY_ID[hexWaits.hero].name} รอบที่ ${hexWaits.round} (ชนะ ${hexWaits.wins})`, `Continue: ${HEROES_BY_ID[hexWaits.hero].name}, round ${hexWaits.round} (${RC.nWins(hexWaits.wins)})`)}</button>
        <button data-a="hexNew">${L('เริ่มเกมใหม่', 'Start a new one')}</button>`
      : '';
  const cards = offered.map(
    (h, n) => `<div class="pk-card${h.id === pickFocus ? ' focused' : ''} own-${heroOwnState(h.id)}" style="--i:${n};--pa:var(--p-${h.line})" data-a="heroFocus" data-i="${h.id}" data-key="${n + 1}" role="button" tabindex="0"
        aria-label="${esc(`${h.name} · ${ownWord(h.id)}`)}" aria-expanded="${h.id === pickFocus}">
      <div class="pk-inner">
        <div class="pk-face pk-front">
          <span class="pk-shine" aria-hidden="true"></span>
          <span class="pk-own">${ownWord(h.id)}</span>
          ${myHeroArt(h.id, '', look(h.id))}
          <b class="pk-nm">${h.name}</b>
          <span class="pk-tag">${lineLabel(h.line)}</span>
          ${pickStatusHTML(h.id)}
        </div>
        <div class="pk-face pk-back">
          <div class="pk-bh"><b class="pk-nm">${h.name}</b><span class="pk-tag">${lineLabel(h.line)}</span></div>
          <p class="pk-style">${h.style}</p>
          <div class="pk-ult"><b>★ ${L('ท่าไม้ตาย', 'Ultimate')} ${esc(h.ult.name)}</b>
            <span class="info-simp">${hexOn() ? L('ซื้อ trait ประจำตัวครบ 3 อย่าง เพื่อปลดท่าไม้ตาย', 'buy this hero’s 3 own traits to unlock it') : L(`ซื้อ skill ${LINE_ICON[h.line]} สาย${LINE_NAME[h.line]} 3 ใบ เพื่อปลดท่าไม้ตาย`, `buy 3 ${LINE_ICON[h.line]} ${LINE_NAME[h.line]} skills to unlock it`)}</span>
            <span class="info-det">${h.ult.trigger} → ${h.ult.effect}</span></div>
          <p class="pk-passive info-det"><span aria-hidden="true">✨</span> ${h.passive}</p>
          <div class="pk-uniq"><img class="skill-icon" src="${skillIcon(h.unique)}" alt=""><b>${SKILLS[h.unique].name}</b>${chipsHTML({ id: h.unique, v: '' })}</div>
        </div>
      </div>
    </div>`,
  ).join('');
  const fh = pickFocus ? HEROES_BY_ID[pickFocus] : null;
  const rules = L(
    `แพ้เสียเลือด ${R.damageFor(1)}–${R.LOSS_CAP} ตามวัน · สู้กับ build ของผู้เล่นอื่นในวันเดียวกัน`,
    `a loss costs ${R.damageFor(1)}–${R.LOSS_CAP} HP depending on the day · you fight other players’ builds from the same day`,
  );
  // the arena's slot sits beside .pickv, not in it: the moon zoom scales .pickv, and layout.ts would read a scaled slot
  return `${stageSlot(true, 'pick-stage bleed')}<div class="pickv${pickFocus ? ' has-focus' : ''}${deal ? ' deal' : ''}"${MM.pickvAttrs(mode)}>
  <div class="pk-veil" aria-hidden="true"></div>
  <div class="pk-top">
    <button class="ghost back" data-a="town" data-key="Escape" aria-label="${esc(L('กลับเมือง', 'Back to town'))}">←</button>
    ${chainOn() ? '' : `<label class="name"><span aria-hidden="true">✏</span> <input id="name" maxlength="24" value="${esc(fetchStore(NAME_KEY) ?? '')}" placeholder="${L('ชื่อของคุณ', 'Your name')}" aria-label="${esc(L('ชื่อของคุณ', 'Your name'))}"></label>`}
  </div>
  <div class="pk-head${runActive() ? '' : ' has-moon'}">
    ${runActive() ? '' : MM.moonButtonHTML(mode, moonName(mode), moonMeta(mode), moonModes())}
    <h2 class="pk-title">${runActive() || hexWaits ? L('รอบที่เล่นค้างไว้', 'Run in progress') : L('เลือกฮีโร่', 'Choose your hero')}</h2>
    <p class="pk-rules" title="${esc(rules)}">🏆 ${L(`ชนะ ${shown.winTarget}`, `${shown.winTarget} wins`)} <span class="sep">·</span> ❤ ${shown.startHp} HP${!runActive() && lastDone() ? ` <span class="sep">·</span> <button class="pk-last" data-a="lastResults">${L('ผลรอบล่าสุด ▸', 'Last run ▸')}</button>` : ''}</p>
    <p class="pk-rules-full info-det">${esc(rules)}</p>
    ${runActive() ? '' : DE.eventCardHTML('pick', startEvent(pickMode))}
    ${!runActive() && FU.farm ? `<p class="pk-mine"><span class="own-have">${L(`มีแล้ว ${FU.farm.owned.length}/${HEROES.length}`, `Yours ${FU.farm.owned.length}/${HEROES.length}`)}</span><span class="own-trial">${L(`ทดลองเล่น ${FU.farm.rotation.filter((h) => !FU.farm!.owned.includes(h)).length}`, `Trial ${FU.farm.rotation.filter((h) => !FU.farm!.owned.includes(h)).length}`)}</span></p>` : ''}
  </div>
  ${resume ? `<div class="pk-resume">${resume}</div>` : ''}
  <div class="pk-cards">${cards}${noRuns && !offered.length ? noTicketHTML() : ''}${!noRuns && !runActive() && !chainOn() && pickMode === 'ranked' && !offered.length ? rankedWaitHTML() : ''}${!runActive() && chainOn() && !offered.length ? chainDrawHTML(noRuns) : ''}</div>
  ${!runActive() && !hexWaits && !pickFocus ? allHeroesStripHTML() : ''}
  ${offered.length ? `<aside class="pk-stats glass"${fh ? ` style="--pa:var(--p-${fh.line})"` : ''}>${fh ? statsHTML(fh.id) : ''}</aside>
  <button class="primary pk-start" data-a="start" data-key="Enter" data-i="${pickFocus ?? ''}">${mode === 'sprint' ? L('เริ่มสปรินต์', 'Start Sprint') : mode === 'ranked' ? L('เริ่มแรงค์', 'Start Ranked') : L('เริ่ม!', 'Start!')} ▶</button>
  <button class="ghost pk-return" data-a="heroBack" data-key="Escape">← ${L('ดูตัวอื่น', 'Other heroes')}</button>
  <div class="pk-peeks" role="group" aria-label="${esc(L('ข้อมูลฮีโร่', 'About the hero'))}">
    <button class="pk-peek" data-a="heroPeek" data-i="info" aria-pressed="false" aria-controls="pk-peek-box"><span class="pp-ico" aria-hidden="true">i</span><small>${L('ข้อมูล', 'Info')}</small></button>
    <button class="pk-peek" data-a="heroPeek" data-i="stats" aria-pressed="false" aria-controls="pk-peek-box"><svg class="pp-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 5.5-3 9.5H7L4 8.5z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M12 7l4.5 3-1.8 5H9.6L8 10.5z" fill="currentColor"/></svg><small>${L('จุดเด่น', 'Strengths')}</small></button>
  </div>
  <div class="pk-peek-box glass" id="pk-peek-box" role="dialog" aria-label="${esc(L('ข้อมูลฮีโร่', 'About the hero'))}" hidden></div>` : ''}
  </div>${runActive() ? '' : MM.moonViewHTML(moonCards(), mode)}`;
}

/** Hero select on chain with no offer shown: drawing (VRF on its way), or Ranked waiting for the player to spend a ticket */
const chainDrawHTML = (noRuns: boolean) =>
  chainStarting || pickMode === 'casual'
    ? `<p class="muted">${L('กำลังสุ่มฮีโร่บน chain…', 'Drawing your heroes on chain…')}</p>`
    : noRuns
      ? ''
      : `<p><button class="primary" data-a="chainDraw">${L(`สุ่มฮีโร่แรงค์ (ใช้ตั๋ว 1 ใบ ${FU.resIcon('ticket')})`, `Draw Ranked heroes (uses 1 ${FU.resIcon('ticket')})`)}</button></p>`;

/** Hero select, Ranked with no ticket left: shown where the cards would be (the way out is Casual, always free) */
const noTicketHTML = () =>
  `<p class="toast pk-noticket">${L('ไม่มีตั๋วแรงค์ · เล่นแบบทั่วไปได้ฟรี หรือทำตั๋วจากไม้และแร่ที่สนามประลอง (ได้ฟรีวันละ 1 ใบ)', 'No ranked tickets · play Casual for free, or craft one from wood and ore at the arena (1 free every day)')} <button class="primary" data-a="pickMode" data-i="casual">${L('เล่นแบบทั่วไป', 'Play Casual')}</button> <button data-a="town">${L('ไปเมือง', 'Go to town')}</button></p>`;

// ---------- who is whose (owner 2026-12-03: the pick and the Hero Hall say it in the same words and colours) ----------
/** have = owned · trial = today's free rotation (the Arena only) · none = not owned (a Ranked offer can still deal it) */
function heroOwnState(id: string): 'have' | 'trial' | 'none' {
  if (!FU.farm) return 'have';
  if (FU.farm.owned.includes(id)) return 'have';
  return FU.farm.rotation.includes(id) ? 'trial' : 'none';
}
function ownWord(id: string): string {
  const s = heroOwnState(id);
  return s === 'have' ? L('มีแล้ว', 'Yours') : s === 'trial' ? L('ทดลองเล่น', 'Trial') : L('ยังไม่มี', 'Not yours');
}
/** the card's one-line state: its Hero Book build and its Seal (no promise that it will be dealt again) */
function pickStatusHTML(id: string): string {
  const v = VU.vault;
  if (!v || !FU.farm) return '';
  const s = heroOwnState(id);
  if (s !== 'have') return `<span class="pk-state">${s === 'trial' ? L('เล่นได้วันนี้ในสนาม · ปลดได้ที่หอฮีโร่', 'Arena only today · unlock in the Hero Hall') : L('แรงค์ให้เล่นได้ · ปลดได้ที่หอฮีโร่', 'Ranked lets you play it · unlock in the Hero Hall')}</span>`;
  const seal = v.seals.find((x) => x.on === id);
  const build = v.saves[id] ? L('มี build ✓', 'build ✓') : L('ยังไม่มี build', 'no build yet');
  const sealTxt = seal ? `${L('ตรา', 'Seal')} ${lineLabel(seal.line)} ${seal.grade}` : L('ยังไม่มีตรา: ชนะ 3+ ได้ตรา', 'no Seal yet: 3+ wins gives one');
  return `<span class="pk-state">${build} · ${sealTxt}</span>`;
}
/** every hero under the cards: yours, today's trial ones, and the rest (where to unlock them) */
function allHeroesStripHTML(): string {
  if (!FU.farm) return '';
  const order = { have: 0, trial: 1, none: 2 } as const;
  const list = [...HEROES].sort((a, b) => order[heroOwnState(a.id)] - order[heroOwnState(b.id)]);
  const chips = list
    .map((h) => `<span class="pk-chip own-${heroOwnState(h.id)}" title="${esc(`${h.name} · ${ownWord(h.id)}`)}">${myHeroArt(h.id, 'tiny', 0)}<small>${esc(h.name)}</small></span>`)
    .join('');
  const n = FU.farm.owned.length;
  return `<div class="pk-all glass"><b>${L(`ฮีโร่ทั้งหมด · มีแล้ว ${n}/${HEROES.length}`, `All heroes · yours ${n}/${HEROES.length}`)}</b><div class="pk-chips">${chips}</div><button class="small ghost" data-a="goto" data-i="hall">${L('ปลดที่หอฮีโร่', 'Unlock in the Hero Hall')}</button></div>`;
}

/** Hero select, Ranked: the server's offer is on its way, or could not be fetched (Ranked needs the server anyway) */
const rankedWaitHTML = () =>
  rankedAsk === 'error'
    ? `<p class="toast">${L('ติดต่อเซิร์ฟเวอร์ไม่ได้ · แรงค์ต้องออนไลน์ (เล่นแบบทั่วไปได้)', 'Cannot reach the server · Ranked needs it (Casual still works)')} <button data-a="rankedRetry">${L('ลองใหม่', 'Try again')}</button></p>`
    : `<p class="muted">${L('กำลังสุ่มฮีโร่แรงค์จากเซิร์ฟเวอร์…', 'Drawing the Ranked heroes on the server…')}</p>`;

/** Hero select: the left panel, a radar of the hero's strengths. */
const statsHTML = (id: string) => `<h3 class="pk-sh">${L('จุดเด่น', 'Strengths')}</h3>${radarHTML(id)}`;

/** Hero select: flip a card open (or close it with null) without re-rendering, so the transitions play out. */
function pickFocusDom(id: string | null) {
  const root = $panel.querySelector<HTMLElement>('.pickv');
  if (!root || root.classList.contains('launch')) return;
  pickFocus = id;
  pickPeekDom(null);
  root.classList.remove('deal');
  root.classList.toggle('has-focus', !!id);
  root.querySelectorAll<HTMLElement>('.pk-card').forEach((c) => {
    const on = c.dataset.i === id;
    c.classList.toggle('focused', on);
    c.setAttribute('aria-expanded', String(on));
  });
  scene.idle(id, id ? pickLook(id) : 0);
  const stats = root.querySelector<HTMLElement>('.pk-stats');
  const start = root.querySelector<HTMLElement>('.pk-start');
  if (id) {
    // a fresh SVG each time, so the radar grows in again for every hero
    if (stats) {
      stats.style.setProperty('--pa', `var(--p-${HEROES_BY_ID[id].line})`);
      stats.innerHTML = statsHTML(id);
    }
    if (start) start.dataset.i = id;
    scene.react('pick');
    sfx('pickup');
    start?.focus({ preventScroll: true });
  } else sfx('drop');
  syncWindows();
}

/**
 * Hero select on small screens (an upright phone, a phone on its side): the open hero stands alone in the arena, and
 * two round buttons beside it show its details or its strengths radar in a window over it (the card and the radar on
 * screen together covered the hero). The same button again, the window's ✕, a press elsewhere or Escape closes it.
 * Wider screens never show the buttons (CSS), so this stays null there.
 */
function pickPeekDom(kind: 'info' | 'stats' | null) {
  const root = $panel.querySelector<HTMLElement>('.pickv');
  const box = root?.querySelector<HTMLElement>('.pk-peek-box');
  const id = pickFocus;
  pickPeek = id && box ? kind : null;
  if (!root || !box) return;
  root.dataset.peek = pickPeek ?? '';
  root.querySelectorAll<HTMLElement>('.pk-peek').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.i === pickPeek)));
  if (pickPeek && id) {
    const h = HEROES_BY_ID[id];
    box.style.setProperty('--pa', `var(--p-${h.line})`);
    const close = `<button class="ghost small pk-peek-x" data-a="heroPeek" data-i="${pickPeek}" aria-label="${esc(L('ปิด', 'Close'))}">✕</button>`;
    // the details: the open card's back face as it is (one source for both); the radar: a fresh one, so it grows in
    const info = root.querySelector('.pk-card.focused .pk-back')?.innerHTML ?? '';
    box.innerHTML = close + (pickPeek === 'info' ? `<div class="pk-peek-info">${info}</div>` : statsHTML(id));
    box.hidden = false;
    sfx('pickup');
  } else {
    box.hidden = true;
    box.innerHTML = '';
  }
  syncWindows();
}

/** Hero select: the chosen card bursts into the arena, then the run starts (same start as before: seed, track, voice). */
function startHero(id: string): 'ok' | 'wait' | 'no' {
  if (launching) return 'ok';
  const seed = offerSeed();
  // a Casual start waits while the store or the farm is still on its way (the first-runs offer guarantee is worked
  // out with them); a request that failed does not block play: the usual offer stands
  if (pickMode === 'casual' && !chainOn() && (vaultLoading || (!VU.vault && !vaultTried) || (!FU.farm && !farmTried))) {
    toast = L('กำลังโหลดข้อมูลฮีโร่ อีกครู่เดียว', 'Loading your heroes, one moment');
    render();
    return 'wait';
  }
  if (seed === null || !offerOf(seed).includes(id)) return 'no'; // only an offered hero can start a run
  if (pickMode === 'ranked' && FU.outOfRuns()) {
    toast = L('ไม่มีตั๋วแรงค์: เล่นแบบทั่วไปได้ฟรี', 'No ranked tickets: play Casual for free');
    render();
    return 'no';
  }
  if (hexOn()) {
    const worn = pickLook(id); // the costume on the card: the run and its fights keep it
    launching = true;
    const root = $panel.querySelector<HTMLElement>('.pickv');
    const quick = !root || reducedMotion();
    root?.classList.add('launch');
    sfx('fight_start', { force: true });
    if (!quick) scene.react('buy');
    setTimeout(() => {
      launching = false;
      nextSeed = null; // the next run gets a fresh offer
      pickFocus = null;
      pickDealt = false;
      heroVoice(id, 'pick', true);
      openHex(id, worn);
    }, quick ? 0 : 650);
    return 'ok';
  }
  const mode = pickMode;
  const rules = startRules();
  const event = startEvent(mode);
  // a Sprint has a relic on day 1: the server deals that offer (the run's relic seed is the server's), asked while the hero steps in
  type SprintOffer = { relics: string[]; re: string[][] } | null;
  const offer: Promise<SprintOffer> = rules === 'sprint'
    ? Promise.race([api.sprintStart(M.playerId(), id).catch(() => null), new Promise<null>((ok) => setTimeout(() => ok(null), 6000))])
    : Promise.resolve(null);
  const go = (dealt: SprintOffer) => {
    // the next run gets a fresh offer (Ranked: the server issues a new one once this run's day 1 is fought)
    launching = false;
    if (mode === 'ranked') dropRankedOffer();
    else nextSeed = null;
    seedPick = null;
    pickFocus = null;
    pickDealt = false;
    run = R.newRun(id, seed, uid(), undefined, rules, event);
    run.mode = mode; // arena mode (farm): the server records it on day 1
    // no answer = no day-1 relic (the server would refuse a relic it did not deal): the shop opens
    if (rules === 'sprint') R.setRelicOffer(run, dealt?.relics ?? [], dealt?.re ?? []);
    track('run_start', { hero: id, mode, rules, ...(event ? { event: event.kind } : {}) });
    if (event) {
      // said once as the run starts (the upright phone's shop has no room for the chip)
      const e = DE.eventLine(event);
      toast = L(`${e.icon} อีเวนต์ของรอบนี้ · ${e.name}: ${e.fx}`, `${e.icon} This run's event · ${e.name}: ${e.fx}`);
    }
    heroVoice(id, 'pick', true); // the hero greets you in its own voice (sim v21)
    view = phaseView(run); // the day-1 shop; a Sprint's day-1 relic first
    saveRun();
    render();
  };
  const root = $panel.querySelector<HTMLElement>('.pickv');
  launching = true;
  if (!root || reducedMotion()) {
    void offer.then(go);
    return 'ok';
  }
  if (root.classList.contains('launch')) return 'ok';
  root.classList.add('launch');
  sfx('fight_start', { force: true });
  scene.react('buy');
  setTimeout(() => void offer.then(go), 650);
  return 'ok';
}

// ---------- the Hex mode (src/web/pick: its own page over the game; its fights play in the arena like a replay) ----------
let hexPage: typeof import('../pick/pick') | null = null;
/** the Hex run that waits on the server, shown on the hero select */
let hexSaved: { hero: string; look: number; round: number; wins: number } | null = null;
let hexAsked = false;
/** the Hex fight on screen: what the server fought, how it went, the run after it, and the way back to the run */
let hexShow: { res: HexResult; run: HexRun; round: number; back: () => void; terms: string; coins: import('../pick/terms').CoinRow[] } | null = null;
/** a new page for every battle, so its entrance plays each time */
let hexPlays = 0;
type HexRun = import('../../sim/pick/run').PickRun;
type HexResult = import('../pick/game').FightResult;
/** wins that finish this run (the showcase's is shorter) */
const hexWins = (r: HexRun) => r.target ?? RULES.classic.winTarget;
const hexOver = () => !!hexShow && hexShow.run.phase !== 'pick';

function askHexRun() {
  if (hexAsked) return;
  hexAsked = true;
  void api.pickRun(M.playerId()).then(
    ({ run: r }) => {
      hexSaved = r && r.run.phase === 'pick' ? { hero: r.run.hero, look: r.run.look ?? 0, round: r.run.round, wins: r.run.wins } : null;
      if (hexSaved && view === 'title') render();
    },
    () => { hexAsked = false; },
  );
}
/** open the run: a new one with this hero, or the one that waits */
function openHex(hero?: string, look = 0, own?: string) {
  hexSaved = null;
  hexAsked = false; // the next hero select asks the server again
  view = 'hexRun';
  render();
  void import('../pick/pick').then(
    (page) => {
      hexPage = page;
      if (view !== 'hexRun') return; // the player left while it loaded
      void page.openPick({ fight: hexFight, leave: leaveHex, own: GT.guildTown() }, { hero, look, own });
    },
    () => {
      toast = L('เปิดโหมดนี้ไม่สำเร็จ ลองอีกครั้ง', 'Could not open this mode, please try again');
      view = 'title';
      render();
    },
  );
}
function leaveHex(failed = false) {
  if (failed) toast = L('เปิดสนามประลองไม่สำเร็จ รอสักครู่แล้วลองอีกครั้ง', 'Could not open the Arena. Wait a moment and try again.');
  hexSaved = null;
  hexAsked = false;
  if (GT.guildTown()) {
    // the run paid the town and trained or took its hero: fresh numbers, and a hero just trained is shown
    view = 'town';
    farmAsked = false;
    selected = null;
    GT.backFromArena((w) => {
      if (view !== 'town') return;
      if (!selected) selected = w;
      render();
    });
    return render();
  }
  view = 'title';
  render();
}
/** the server's fight, played in the arena from the same boards and seed */
function hexFight(res: HexResult, after: HexRun, round: number, back: () => void, about: { terms: string; coins: import('../pick/terms').CoinRow[] }) {
  sfx('fight_start');
  curtain(() => startHexFight({ res, run: after, round, back, ...about }), '⚔️', L(`รอบที่ ${round}`, `Round ${round}`));
}
function startHexFight(show: NonNullable<typeof hexShow>) {
  const { res, round } = show;
  const { a, b, seed } = res.replay;
  hexShow = show;
  const side = (t: typeof a) => hexPage!.buildOf(t);
  replay = { id: '', v: SIM_VERSION, day: round, seed, winner: res.won ? 0 : res.draw ? -1 : 1, a: { name: playerName(), build: { ...side(a), look: a.look ?? 0 } }, b: { name: res.name || `AI · ${withLang('th', () => HEROES_BY_ID[b.hero].name)}`, ai: !res.name, build: side(b) } };
  setVoiceHero(a.hero);
  voice('fight');
  music('battle');
  playReplay();
}

// ---------- play again: the last hero and mode, one tap (the run-end screen, the town's shortcut) ----------
/** the hero and mode of the last finished run: the one on the end screen, else the newest in this browser's history */
function lastPlayed(): { hero: string; mode: RP.ArenaMode; rules: RulesId } | null {
  if (run && (run.phase === 'won' || run.phase === 'dead')) return { hero: run.hero, mode: run.mode ?? 'casual', rules: rulesOf(run).id };
  const h = M.localHistory()[0];
  return h && HEROES_BY_ID[h.hero] ? { hero: h.hero, mode: h.mode === 'ranked' ? 'ranked' : 'casual', rules: h.mode !== 'ranked' && h.rules === 'sprint' ? 'sprint' : 'classic' } : null;
}
/** what "Play again" does right now (features/run-end/replay.ts has the rules); null = no finished run to repeat */
function replayNow(): (RP.ReplayPlan & { hero: string }) | null {
  const last = lastPlayed();
  if (!last || !HEROES_BY_ID[last.hero]) return null;
  const usable = FU.usablePool();
  const noTicket = FU.outOfRuns();
  // the same hero in Ranked needs the server's offer to deal it again: ask for the offer (once, like the hero pick)
  if (last.mode === 'ranked' && !noTicket && !chainOn() && rankedSeed === null && rankedAsk === 'idle') askRankedOffer();
  return {
    hero: last.hero,
    ...RP.replayPlan({
      hero: last.hero, heroName: HEROES_BY_ID[last.hero].name, mode: last.mode, rules: last.rules, chain: chainOn(),
      casualOk: !seedPick && (!usable || usable.includes(last.hero)), noTicket,
      rankedOffer: rankedSeed === null ? null : R.offerFor('ranked', rankedSeed),
    }),
  };
}
/**
 * A Casual seed whose offer has this hero. The Casual seed is the browser's to roll (randSeed), and the offer for a
 * seed stays the sim's (R.offerFor, with the usable heroes and the first-runs guarantee): this only rolls until the
 * hero is among the offered ones, so the start is checked like any other pick.
 */
function casualSeedWith(hero: string): number | null {
  if (seedPick) return null;
  const usable = FU.usablePool() ?? undefined;
  const need = sealNeed();
  const has = (s: number) => R.offerFor('casual', s, usable, need).includes(hero);
  if (nextSeed !== null && has(nextSeed)) return nextSeed;
  for (let i = 0; i < 300; i++) {
    const s = randSeed();
    if (has(s)) return s;
  }
  return null;
}
/** a "Play again" tap that waits for the store or the farm (the first-runs guarantee is worked out with them): it starts when they arrive */
let replayWaiting: 'end' | 'town' | null = null;
/** the store or the farm arrived: a "Play again" that waited for it goes on, if its screen is still up */
function resumeReplay() {
  const w = replayWaiting;
  if (!w) return;
  if (view === (w === 'end' ? 'over' : 'town')) replayGo(w, true);
  else replayWaiting = null;
}
/** "Play again": start the plan's run at once, else open the hero pick in the plan's mode (never a dead end) */
function replayGo(src: 'end' | 'town', retry = false) {
  if (launching || runActive()) return;
  replayWaiting = null;
  const plan = replayNow();
  if (plan && !retry) track('replay_tap', { src, same: plan.same ? 1 : 0, mode: plan.mode });
  if (plan && pickMode !== plan.mode) {
    pickMode = plan.mode;
    store('mochi.mode', pickMode);
  }
  // the same kind of run again: a Sprint stays a Sprint, a Classic stays Classic (a Ranked run that falls back to Casual plays Classic)
  if (plan && plan.mode === 'casual' && pickRules !== plan.rules) {
    pickRules = plan.rules;
    store(RULES_KEY, pickRules);
  }
  if (plan?.go === 'start') {
    if (plan.mode === 'casual') {
      const s = casualSeedWith(plan.hero);
      if (s !== null) nextSeed = s;
    }
    const res = startHero(plan.hero);
    if (res === 'ok') {
      sfx('fight_start', { force: true });
      return;
    }
    if (res === 'wait') {
      replayWaiting = src;
      return;
    }
  }
  if (run && (run.phase === 'won' || run.phase === 'dead')) run = null;
  pickFocus = null;
  view = 'title';
  saveRun();
  render();
}

/** Buy-button label: "Buy (coin) 3"; when it can't be bought, the reason, plus the price in red if gold is short. */
function buyLabel(why: string, verb: string, price: number, poor: boolean) {
  if (!why) return `${verb} ${coinHTML(price)}`;
  return poor ? `<span class="why">${why}</span> ${coinHTML(price, true)}` : why;
}

/** Shop card that sells +1 skill slot. */
function slotCard(r: R.RunState) {
  const price = R.slotPrice(r);
  const maxed = R.slotsOf(r) >= R.MAX_SLOTS;
  // sim v19: no slot while one is still empty (a lone-wolf build never needs one)
  const spare = r.skills.length < R.slotsOf(r);
  const why = maxed ? L('เต็มแล้ว', 'Maxed') : spare ? L('ยังมีช่องว่าง', 'A slot is still empty') : r.gold < price ? L('เงินไม่พอ', 'Not enough gold') : '';
  return `<div class="card offer expand extra${!maxed && r.gold < price ? ' poor' : ''}" title="${L('ช่อง skill +1 ถาวรทั้งรอบ ราคาขึ้นทุกครั้งที่ซื้อ', '+1 skill slot for the whole run; the price goes up each time')}">
    <div class="offer-icon offer-art" aria-hidden="true">＋</div>
    <div class="offer-body">
    <div class="offer-name"><span class="on-t">${L('ช่อง skill +1', '+1 skill slot')}</span></div>
    <div class="offer-meta"><span class="mark">${L('ถาวรทั้งรอบ', 'whole run')}</span></div>
    <div class="offer-desc">${maxed ? L(`มีครบ ${R.MAX_SLOTS} ช่องแล้ว`, `All ${R.MAX_SLOTS} slots owned`) : L(`ถาวรทั้งรอบ · ${R.slotsOf(r)}/${R.MAX_SLOTS} ช่อง · ถัดไป ${price + 2}`, `Whole run · ${R.slotsOf(r)}/${R.MAX_SLOTS} slots · next ${price + 2}`)}</div>
    <button class="buy" data-a="slot" data-key="s" ${why ? 'disabled' : ''}>${buyLabel(why, L('ซื้อ', 'Buy'), price, !maxed && r.gold < price)}</button>
    </div>
  </div>`;
}

/** Shop card for พรจันทร์ (moon wish): the late-run gold sink, a random upgrade (or a random mark once all are Lv3). */
function wishCard(r: R.RunState) {
  const kind = R.wishKind(r);
  const price = R.wishPrice(r);
  const why = !r.skills.length ? L('ยังไม่มี skill', 'No skills yet') : !kind ? L('ครบทุกอย่างแล้ว', 'All done') : r.gold < price ? L('เงินไม่พอ', 'Not enough gold') : '';
  const below = r.skills.filter((k) => lvOf(k.v) < R.MAX_LV).length;
  const unmarked = r.skills.filter((k) => !k.mark && !k.markHidden).length;
  const left = R.WISH_MARKS_MAX - (r.wishMarks ?? 0);
  // one clear line: what this wish gives now, and why (never two rules that read as if they clash)
  const desc = !r.skills.length
    ? L('ซื้อ skill ก่อน', 'Buy a skill first')
    : kind === 'mark'
      ? `<span class="wish-kind mk">✦ ${L('ให้ตรา', 'Gives a mark')}</span> ${L(`ทุกตัว Lv3 แล้ว: สุ่มตราใส่ 1 ใน ${unmarked} ตัวที่ยังไม่มีตรา · เหลือ ${left} ครั้ง`, `All Lv3: a random mark on 1 of ${unmarked} unmarked skills · ${left} left`)}`
      : kind === 'upgrade'
        ? `<span class="wish-kind up">▲ ${L('ให้อัปเกรด', 'Gives an upgrade')}</span> ${L(`สุ่มอัป 1 ใน ${below} ตัวที่ยังไม่ Lv3 (สุ่มทาง)`, `1 of ${below} skills below Lv3 goes up (random branch)`)}${left > 0 && r.day >= rulesOf(r).lv3Day ? `<br><small class="muted">${L(`ให้ตราได้เมื่อทุกตัว Lv3 (เหลือ ${below})`, `marks once all are Lv3 (${below} to go)`)}</small>` : ''}`
        : `<span class="wish-kind no">${L('หมดแล้ว', 'Nothing left')}</span> ${(r.wishMarks ?? 0) >= R.WISH_MARKS_MAX ? L(`ใช้ตราจากพรครบ ${R.WISH_MARKS_MAX} แล้ว`, `All ${R.WISH_MARKS_MAX} wish marks used`) : L('ทุกตัวมีตราแล้ว', 'Every skill has a mark')}`;
  const tip = `<div class="tt-h"><b>${L('🌙 พรจันทร์', '🌙 Moon Wish')}</b></div><div class="desc">${L(
    `ใช้เงินที่เหลือ: สุ่ม skill และทางให้ (ช่องเดิม โบนัสเดิม)<br>
    · <b>ให้อัปเกรด</b> ถ้ายังมี skill ต่ำกว่า Lv3<br>
    · <b>ให้ตรา</b> เมื่อทุกตัว Lv3 แล้วเท่านั้น (+${R.MARK_WISH_EXTRA} เงิน, ${R.WISH_MARKS_MAX} ครั้งต่อรอบ)<br>
    · ราคาเริ่ม ${R.WISH_BASE} และ +2 ทุกครั้งในวันเดียวกัน`,
    `For spare gold: picks the skill and branch at random (same slot, same bonuses)<br>
    · <b>an upgrade</b> while any skill is below Lv3<br>
    · <b>a mark</b> only once every skill is Lv3 (+${R.MARK_WISH_EXTRA} gold, ${R.WISH_MARKS_MAX} a run)<br>
    · starts at ${R.WISH_BASE}, +2 for each wish already made that day`,
  )}</div>`;
  return `<div class="card offer extra wish${kind && r.skills.length && r.gold < price ? ' poor' : ''}" data-ttxt="${esc(tip)}">
    <div class="offer-icon offer-art" aria-hidden="true">🌙</div>
    <div class="offer-body">
    <div class="offer-name"><span class="on-t">${L('พรจันทร์', 'Moon Wish')}</span> <button class="cx-q-link" data-codex="shop:wish" aria-label="${esc(L('พรจันทร์ในคู่มือ', 'Moon wish in the codex'))}">?</button></div>
    <div class="offer-meta"><span class="mark">${L('สุ่มให้', 'random')}</span></div>
    <div class="offer-desc">${desc}</div>
    <button class="buy" data-a="wish" data-key="w" ${why ? 'disabled' : ''}>${buyLabel(why, L('ขอพร', 'Wish'), price, !!kind && r.skills.length > 0 && r.gold < price)}</button>
    </div>
  </div>`;
}

/** Re-draw only the timeline for a list order (used live while dragging). */
function previewOrder(order: number[]) {
  const r = run;
  const el = document.getElementById('timeline');
  if (!r || !el) return;
  const skills = order.map((i) => r.skills[i]).slice(0, R.slotsOf(r));
  // the timeline runs a fight: only when it is on screen (a phone's simple list hides it)
  if (el.getClientRects().length) el.innerHTML = timelineHTML(skills, r.hero);
  dragPreview($panel, r, order);
}

/** one-shot effects to play right after the next render (coins flying, a row popping) */
let afterRender: (() => void) | null = null;
/** the gold pill on screen (a phone shows the HUD one, the stall's is hidden there) */
const goldPillRect = () =>
  [...$panel.querySelectorAll('.gold-pill')].map((e) => e.getBoundingClientRect()).find((b) => b.width > 0) ?? null;

/** Undo of the last buy / sell (the toast's เลิกทำ): the run goes back to the state from before it. */
function undoShop() {
  if (!run || view !== 'shop') return dropUndo();
  const prev = takeUndo(run);
  if (!prev) return;
  run = prev;
  branchOpen = null;
  treeOpen = null;
  [keeperLine, keeperMood] = [L('ไม่เป็นไร คืนเงินให้ครบเลย', 'No problem, full refund!'), 'talk'];
  track('shop_undo');
  sfx('sell');
  saveRun();
  render();
}
/** a buy / sell can be undone (chain mode too: the undo takes its queued actions back while they are unsent) */
const undoable = () => true;

/** Why shop offer i can't be bought right now ('' = it can). Same checks as run.buy, for the UI. */
function offerWhy(r: R.RunState, i: number) {
  const o = r.shop[i];
  if (!o) return L('ซื้อแล้ว', 'Bought');
  if (o.v !== '' && !R.upgradeOf(r, o)) return L('ใช้ไม่ได้แล้ว', 'No longer fits');
  if (r.gold < R.priceOf(o)) return L('เงินไม่พอ', 'Not enough gold');
  if (o.v === '' && r.skills.length >= R.slotsOf(r)) return L('ช่องเต็ม', 'Slots full');
  return '';
}

/**
 * Buy shop offer i through run.buy (the same rule the server re-checks at fight time). A new skill then moves from
 * the end of the list to `pos` (null = the last free slot, the end of the list); an upgrade stays put.
 * The toast after it can undo the buy (full price back) for a few seconds.
 */
function buyOffer(i: number, pos: number | null, pick?: string): string | null {
  const r = run!;
  const o = r.shop[i];
  if (!o) return R.buy(r, i);
  const up = R.upgradeOf(r, o);
  const upIdx = up ? r.skills.indexOf(up) : -1;
  const at = o.v === '' ? Math.max(0, Math.min(r.skills.length, pos ?? r.skills.length)) : upIdx;
  const from = $panel.querySelector(`.card.offer[data-tip="s:${i}"]`)?.getBoundingClientRect() ?? null;
  const before = snapshot(r);
  const price = R.priceOf(o);
  const err = R.buy(r, i, pick);
  if (err) return err;
  shelfMovedAt = performance.now();
  if (o.v === '') for (let k = r.skills.length - 1; k > at; k--) R.moveSkill(r, k, -1);
  coachDone('buy');
  navigator.vibrate?.(12);
  if (undoable()) {
    const name = nodeOf(r.skills[at]).name;
    offerUndo(before, r, up ? L(`อัปเกรด ${name} −${price}`, `Upgraded ${name} −${price}`) : L(`ซื้อ ${name} −${price}`, `Bought ${name} −${price}`), undoShop);
  }
  afterRender = () => {
    coinFly(goldPillRect(), from);
    popRow($panel.querySelector<HTMLElement>(`.skillrow[data-i="${at}"]`), upIdx >= 0);
    popRow($panel.querySelector<HTMLElement>(`.peek-tab .pt-ico:nth-of-type(${at + 1})`), false);
    popRow($panel.querySelector<HTMLElement>(`.slot-row .sr-slot[data-si="${at}"]`), false);
  };
  return null;
}

/** Sell skill i (button or the coin jar): coins fly back into the gold pill. */
function sellSkill(i: number, from: DOMRect | null) {
  const r = run;
  if (!r || view !== 'shop' || !r.skills[i]) return;
  const before = snapshot(r);
  const k = r.skills[i];
  const gain = R.sellPrice(k);
  R.sell(r, i);
  coachDone('sell');
  navigator.vibrate?.(12);
  if (undoable()) offerUndo(before, r, L(`ขาย ${nodeOf(k).name} +${gain}`, `Sold ${nodeOf(k).name} +${gain}`), undoShop);
  afterRender = () => coinFly(from, goldPillRect());
  sfx('sell');
  saveRun();
  render();
  scene.react('sell');
}

/** A card dropped into the skill list (mouse drag) or onto the phone's slot row: buy it at `pos` (null = upgrade). */
function dragBuy(i: number, pos: number | null) {
  if (!run || view !== 'shop') return;
  // an upgrade with two branches: the player picks one first (the same branch picker as its button)
  const o = run.shop[i];
  if (o && R.upgradeOf(run, o) && R.offerChoices(run, o).length > 1) {
    branchOpen = i;
    render();
    return;
  }
  const err = buyOffer(i, pos);
  if (err) {
    toast = runErr(err);
    afterRender = null;
  }
  sfx(err ? 'click' : 'buy');
  saveRun();
  render();
  if (!err) scene.react('buy');
}

/** Drop from the drag: move skill `from` to position `to`. */
function dropSkill(from: number, to: number) {
  const r = run;
  if (!r || view !== 'shop' || !r.skills[from]) return;
  // one step at a time through R.moveSkill (= the same order as taking it out and inserting it at `to`), so chain
  // mode queues every move for the chain; editing r.skills directly changed only the screen, not the build fought
  const end = Math.max(0, Math.min(to, r.skills.length - 1));
  for (let i = from; i < end; i++) R.moveSkill(r, i, 1);
  for (let i = from; i > end; i--) R.moveSkill(r, i, -1);
  if (from !== to) coachDone('order');
  saveRun();
  render();
}

/**
 * Branch choice (sim v17): an upgrade card shows both next branches with their changes and rarity; the player taps one.
 * Empty when the offer has no choice (a new skill, a star, a stale card).
 */
function choiceHTML(r: R.RunState, o: R.Offer, i: number, why: string, price: number, poor: boolean) {
  const up = R.upgradeOf(r, o);
  const opts = R.offerChoices(r, o);
  if (!up || opts.length < 2) return '';
  const names = opts
    .map((v) => {
      const rar = rarityOf(o.id, v);
      const nx = epicAfter(o.id, v);
      return `<span class="bp-n rar-${rar}">${esc(nodeOf({ id: o.id, v }).name)}<i>${rar === 'epic' ? L('◆ มหากาพย์', '◆ epic') : rar === 'rare' ? L('◇ หายาก', '◇ rare') : nx ? L('◆ ทางสู่มหากาพย์', '◆ leads to epic') : SKILLS[o.id].tree[v[0] as 'a'].style ?? ''}</i></span>`;
    })
    .join('');
  return `<div class="branch-pick bp-mini"><div class="bp-names">${names}</div>
    <button class="buy" data-a="branchOpen" data-i="${i}" ${why ? 'disabled' : ''}>${buyLabel(why, L('เลือกทาง ▸', 'Pick a branch ▸'), price, poor)}</button></div>`;
}

/** shop offer whose two branches are open side by side (null = closed) */
let branchOpen: number | null = null;
/** The branch picker: both next branches side by side, rarity frames, before → after and what each leads to. */
function branchHTML() {
  const r = run;
  if (branchOpen === null || !r || view !== 'shop') return '';
  const o = r.shop[branchOpen];
  const up = o ? R.upgradeOf(r, o) : null;
  const opts = o ? R.offerChoices(r, o) : [];
  if (!o || !up || opts.length < 2) return '';
  const price = R.priceOf(o);
  const why = offerWhy(r, branchOpen);
  const poor = r.gold < price;
  const th = getLang() !== 'en';
  const now = simpleText(up);
  const card = (v: Variant, j: number) => {
    const k = { id: o.id, v };
    const rar = rarityOf(o.id, v);
    const diff = upgradeDiff(nodeOf(up), nodeOf(k), th);
    const nx = lvOf(v) < R.MAX_LV ? nextVariants(v).map((x) => ({ x, rar: rarityOf(o.id, x) })) : [];
    return `<div class="bp-opt rar-${rar}">
      ${rar !== 'common' ? `<span class="bp-rar">${D.rarityName(rar)}</span>` : ''}
      <h4>${esc(nodeOf(k).name)} <small>Lv${lvOf(v)}</small></h4>
      <span class="bp-style info-det">${L('ทาง', 'Branch')} ${v.toUpperCase()}${SKILLS[o.id].tree[v[0] as 'a'].style ? ` · ${esc(SKILLS[o.id].tree[v[0] as 'a'].style!)}` : ''}</span>
      <dl class="bp-ba info-det"><dt>${L('ตอนนี้', 'Now')}</dt><dd>${esc(now)}</dd><dt>${L('หลังอัป', 'After')}</dt><dd class="after">${esc(simpleText(k))}</dd></dl>
      <div class="bp-simple info-simp">${simpleSkillHTML(k)}</div>
      ${diff.length ? `<div class="bp-diff">${diff.map((d) => `<span class="${d.worse ? 'worse' : ''}">${esc(d.text)}${d.worse ? ' ▼' : ''}</span>`).join('')}</div>` : ''}
      ${nx.length ? `<div class="bp-next info-det">${L('Lv3 ต่อไป', 'Lv3 next')}: ${nx.map((n) => `${esc(nodeOf({ id: o.id, v: n.x }).name)}${n.rar === 'epic' ? ' ◆' : n.rar === 'rare' ? ' ◇' : ''}`).join(L(' หรือ ', ' or '))}</div>` : ''}
      <button class="buy primary" data-a="buy" data-i="${branchOpen}" data-v="${v}" data-key-focus="${j + 1} ${j ? 'b ArrowRight' : 'a ArrowLeft'}"${j ? '' : ' data-key-autofocus'} ${why ? 'disabled' : ''}>${buyLabel(why, L('เลือกทางนี้', 'Take this branch'), price, poor)}</button>
    </div>`;
  };
  return `<div class="modal bp-modal" data-a="branchClose"><div class="modal-box bp-box" role="dialog" aria-modal="true" aria-label="${esc(L('เลือกทางอัปเกรด', 'Pick an upgrade branch'))}">
    <div class="bp-head"><img class="skill-icon" src="${skillIcon(o.id)}" alt=""><h3>${L('เลือกทาง', 'Pick a branch')}: ${esc(nodeOf(up).name)} Lv${lvOf(up.v)} → Lv${lvOf(o.v)}<small class="info-det">${L('เลือกแล้วย้อนกลับไม่ได้ · ช่องเดิม โบนัสเชื่อมต่อเดิม', 'No going back · same slot, same connect bonuses')}</small>${finePointer() ? `<small class="bp-keys">${L('<kbd>1</kbd> <kbd>2</kbd> หรือ <kbd>←</kbd> <kbd>→</kbd> เลือก · <kbd>⏎</kbd> ซื้อทางนี้ · <kbd>Esc</kbd> ปิด', '<kbd>1</kbd> <kbd>2</kbd> or <kbd>←</kbd> <kbd>→</kbd> choose · <kbd>⏎</kbd> take it · <kbd>Esc</kbd> close')}</small>` : ''}</h3>
      <button class="small ghost" data-a="branchClose" data-key="Escape">${L('ปิด ✕', 'Close ✕')}</button></div>
    <div class="bp-opts">${opts.map(card).join('')}</div>
  </div></div>`;
}

/** Relic day (sim v17): pick 1 of 3 run relics, or skip. Each card says what it does, if it fits your build and its risk. */
function renderRelic() {
  const r = run!;
  scene.idle(r.hero, R.lookOf(r));
  const cards = (r.relicOffer ?? []).map((id, i) => D.relicCardHTML(id, i, r.skills)).join('');
  return `<div class="lay">
  ${daySplashHTML(r)}
  <div class="lay-side">${stageSlot(true)}</div>
  <section class="lay-main glass relic-view">
  <h2>${L(`วันที่ ${r.day}: เลือกของวิเศษ`, `Day ${r.day}: pick a relic`)} <button class="cx-q-link" data-codex="relics" aria-label="${esc(L('ของวิเศษในคู่มือ', 'Relics in the codex'))}">?</button></h2>
  <p class="rv-lead">${L('เลือก 1 ชิ้น ใช้ได้ทั้งรอบ หรือข้ามไป', 'Pick 1; it lasts the whole run. Or skip')}</p>
  ${relicsHTML(r.relics)}
  <div class="shop relic-shop">${cards}</div>
  <div class="actions">${R.relicRerollsLeft(r) ? `<button class="relic-re" data-a="relicReroll" data-key="r" title="${esc(L('3 ชิ้นนี้จะหายไป แล้วได้ 3 ชิ้นใหม่ (ฟรี)', 'These 3 go away and you get 3 new ones (free)'))}">🎲 ${L(`สุ่มใหม่ (ฟรี เหลือ ${R.relicRerollsLeft(r)})`, `Reroll (free, ${R.relicRerollsLeft(r)} left)`)}</button>` : ''}<button class="ghost" data-a="relic" data-i="-1" data-key="x">${L('ข้าม ไม่เอาชิ้นไหน', 'Skip, take none')}</button></div>
  ${(r.relicRolls ?? 0) > 0 && !R.relicRerollsLeft(r) ? `<p class="muted small">${L('สุ่มใหม่แล้ว: ชุดนี้คือชุดสุดท้าย', 'Rerolled: this is the last set')}</p>` : ''}
  </section>
  </div>`;
}

/** a mouse (or trackpad) that can hover: the keyboard shortcut hints show */
const finePointer = () => screenIs('mouse');
/** a phone held upright: the shop is one column with a swipeable card carousel (shop3.css uses the same query) */
const PHONE_Q = mq(...LAYOUT.phoneUp);
const phoneShop = () => typeof matchMedia === 'function' && matchMedia(PHONE_Q).matches;
/** a phone on its side: the stall is too short for two rows of cards, so a page is one row of 3 (shop2.css) */
const SHORT_Q = mq(...LAYOUT.phoneSide);
const shortShop = () => typeof matchMedia === 'function' && matchMedia(SHORT_Q).matches;
/** a wide screen under 800px tall (a tablet sideways with its browser bar, a laptop): two rows of cards did not fit
 * the stall (264 of 342px at 1024x700) and the second hid behind the page arrows, so a page is one row of 3 there too
 * (shop3.css) */
const ROW_Q = mq(...LAYOUT.wideMid);
const rowShop = () => typeof matchMedia === 'function' && matchMedia(ROW_Q).matches;
/** a landscape screen taller than a sideways phone and at least 900px wide (PC, tablet; a narrower window keeps the
 * edge drawer: eight slots and the jar need the room): the cards beside the hero, the skill row under them with Fight
 * beside it, and the full skill list as a sheet on demand (shop3.css .shop-wide, same query) */
const WIDE_Q = mq(...LAYOUT.desk); // wider than square: the upright rules never apply
const wideShop = () => typeof matchMedia === 'function' && matchMedia(WIDE_Q).matches && !phoneShop();
/** keyboard shortcut badge (desktop only, CSS) */
const kbd = (k: string) => `<kbd class="kb-hint" aria-hidden="true">${k}</kbd>`;

/** Reroll button (the stall header; on a phone also the bottom bar). */
function rerollHTML(r: R.RunState, cls = '') {
  return `<button class="reroll ${cls}" data-a="reroll" ${r.gold < R.rerollPrice(r) ? 'disabled' : ''} title="${L('สุ่มการ์ดใหม่ (การ์ดที่ล็อกไว้อยู่ต่อ) · ครั้งแรกของวันฟรี', 'New cards (locked cards stay) · the first one each day is free')}">${L('🎲 สุ่มใหม่', '🎲 Reroll')} ${R.rerollPrice(r) ? coinHTML(R.REROLL) : `<b class="free-tag">${L('ฟรี', 'FREE')}</b>`}${cls ? '' : kbd('R')}</button>`;
}

/**
 * "Pick for me" is offered in a Casual shop only. Ranked stays pure: it would still be the player's own run and legal
 * buys, but every choice in a Ranked build is the player's own (fairness between players who do and do not use it).
 * Not in the guided tutorial (it teaches buying by hand). Chain mode: the plan's buys and moves are queued like taps.
 */
const pickForMeOn = (r: R.RunState) => r.mode !== 'ranked' && r.phase === 'shop' && !document.querySelector('.gd-root');
const PICK_KEY = 'mochi.pickForMe';
/** The button (stall header; on a phone the bottom bar). `n` = cards it would buy now (0 = nothing fits the gold). */
function pickForMeHTML(r: R.RunState, n: number, cls = '') {
  if (!pickForMeOn(r)) return '';
  const what = n
    ? L('ซื้อการ์ดที่เข้ากับสายของ build ให้ด้วยเงินวันนี้ (เลิกทำได้)', 'Buys the cards that fit your build’s lines with today’s gold (you can undo it)')
    : L('วันนี้ไม่มีการ์ดที่ซื้อได้แล้ว', 'No card left that today’s gold can buy');
  return `<button class="pickme ${cls}" data-a="pickForMe" ${n ? '' : 'disabled'} title="${esc(what)}" aria-label="${esc(`${L('เลือกให้หน่อย', 'Pick for me')}: ${what}`)}"><span class="pm-i" aria-hidden="true">✨</span> <span class="pm-t">${cls ? L('เลือกให้', 'Pick for me') : L('เลือกให้หน่อย', 'Pick for me')}</span></button>`;
}
/** The tap: buy the plan's cards in one go, with one undo for all of it (the same toast as a tap-buy). */
function pickForMeNow() {
  const r = run;
  if (!r || view !== 'shop' || !pickForMeOn(r)) return;
  if (!planPicks(r, tipIds).steps.length) return;
  const before = snapshot(r);
  // chain mode: plan again with runChain's actions, so every buy and move of it is also queued for the program
  const plan = chainOn() ? planPicks(r, tipIds, R) : planPicks(r, tipIds);
  run = plan.run;
  branchOpen = null;
  treeOpen = null;
  shelfMovedAt = performance.now();
  navigator.vibrate?.(12);
  const names = plan.steps.map((x) => x.name);
  const list = names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
  offerUndo(before, run, L(`เลือกให้: ${list} −${plan.spent}`, `Picked for you: ${list} −${plan.spent}`), undoShop);
  track('pick_for_me', { day: r.day, n: plan.steps.length });
  // the first use says in one line what it did (the button's title says it too)
  if (fetchStore(PICK_KEY) !== '1') {
    store(PICK_KEY, '1');
    toast = L('ซื้อการ์ดที่เข้ากับสายของ build ให้แล้วด้วยเงินวันนี้ · กดเลิกทำเพื่อคืนทั้งหมด', 'Bought what fits your build’s lines with today’s gold · Undo takes it all back');
  }
  [keeperLine, keeperMood] = [L('เลือกให้แล้วจ้า! ♪', 'Picked for you! ♪'), 'happy'];
  const at = plan.steps.map((x) => plan.run.skills.findIndex((k) => k.id === x.id)).filter((i) => i >= 0);
  afterRender = () => {
    for (const i of at) {
      popRow($panel.querySelector<HTMLElement>(`.skillrow[data-i="${i}"]`), false);
      popRow($panel.querySelector<HTMLElement>(`.peek-tab .pt-ico:nth-of-type(${i + 1})`), false);
      popRow($panel.querySelector<HTMLElement>(`.slot-row .sr-slot[data-si="${i}"]`), false);
    }
  };
  sfx('buy');
  saveRun();
  render();
  scene.react('buy');
}

function renderShop() {
  const r = run!;
  scene.idle(r.hero, R.lookOf(r));
  const hero = HEROES_BY_ID[r.hero];
  const slots = R.slotsOf(r);
  // a bought card leaves the shelf and the cards after it close up (moon wish comes forward), so the number key of a
  // card is its place on the shelf now; data-tip / data-i stay the run's own shop index
  let place = 0;
  const shop = r.shop
    .map((o, i) => {
      if (!o) return '';
      const no = ++place;
      const d = SKILLS[o.id];
      const node = d.tree[o.v as '' | 'a'];
      const up = R.upgradeOf(r, o);
      const price = R.priceOf(o);
      const stale = o.v !== '' && !up;
      const full = o.v === '' && r.skills.length >= slots;
      const why = stale ? L('ใช้ไม่ได้แล้ว', 'No longer fits') : r.gold < price ? L('เงินไม่พอ', 'Not enough gold') : full ? L('ช่องเต็ม', 'Slots full') : '';
      const branch = o.v ? d.tree[o.v[0] as 'a' | 'b'].style : '';
      // which of the offer's bonuses an owned skill could switch on
      const can = new Set((o.bonus ?? []).map((b, bi) => (r.skills.some((k) => matches(b.t, k)) ? bi : -1)).filter((bi) => bi >= 0));
      const locked = R.isLocked(r, i);
      const lockBtn = `<button class="lock${locked ? ' on' : ''}" data-a="lock" data-i="${i}" aria-pressed="${locked}"
        aria-label="${locked ? L('ปลดล็อกการ์ดนี้', 'Unlock this card') : L('ล็อกการ์ดนี้ไว้ถึงพรุ่งนี้', 'Lock this card until tomorrow')}" title="${locked ? L('ล็อกอยู่: การ์ดนี้จะอยู่ต่อแม้สุ่มใหม่หรือข้ามวัน (กดเพื่อปลด)', 'Locked: this card stays through rerolls and the next day (press to unlock)') : L('ล็อก: เก็บการ์ดนี้ไว้ถึงพรุ่งนี้ (ฟรี)', 'Lock: keep this card until tomorrow (free)')}">${locked ? '🔒' : '🔓'}</button>`;
      const poor = !stale && r.gold < price;
      const isUp = !!up;
      const badge = isUp
        ? `<span class="up-badge" aria-label="${L(`อัปเกรดเป็น Lv${lvOf(o.v)}`, `Upgrades to Lv${lvOf(o.v)}`)}">▲ Lv${lvOf(o.v)}</span><span class="up-shine" aria-hidden="true"></span>`
        : '';
      const tipped = tipIds.includes(o.id);
      // simple mode: the level line and ⓘ step back (the ▲ badge, the star pips and the detail sheet carry them)
      return `<div class="card offer line-${d.line}${tipped ? ' tip-pick' : ''}${d.hero ? ' uniq' : ''}${o.v ? ' upgrade' : ''}${o.star ? ' star-card' : ''}${isUp ? ' can-up' : ''}${locked ? ' locked' : ''}${poor ? ' poor' : ''}${why ? ' nobuy' : ''}" data-tip="s:${i}" data-sheet="s:${i}">
        ${badge}${no <= 5 ? kbd(String(no)) : ''}${tipped ? `<span class="tip-badge">💡 ${L('ไฟต์ที่แล้วแนะนำ', 'Last fight’s tip')}</span>` : ''}<button class="card-info" data-a="cardInfo" data-i="s:${i}" aria-label="${esc(L(`ดูรายละเอียด ${node.name}`, `${node.name}: details`))}"><span aria-hidden="true">i</span></button><div class="offer-top">${lockBtn}<span class="offer-lv${o.star && up ? '' : ' info-det'}">${o.star && up ? `<span class="sc-head">${D.starPips(up.star ?? 0, true)} <b>+★</b></span>` : isUp ? `Lv${lvOf(up.v)} → <b>Lv${lvOf(o.v)}</b>` : `Lv${lvOf(o.v)}`}</span><span class="info-det">${treeBtn(o.id, up ? up.v : null, o.v)}</span></div>
        <div class="offer-icon"><img class="skill-icon" src="${skillIcon(o.id)}" alt="" draggable="false"></div>
        <div class="offer-body">
        <div class="offer-name"><span class="on-t">${o.star ? `${node.name}` : up && R.offerChoices(r, o).length > 1 ? nodeOf(up).name : node.name}</span></div>
        <div class="offer-meta">${o.star ? '' : o.v ? `<span class="up">▲ ${L('อัปเกรด', 'Upgrade')} ${d.name}${branch ? ` · ${branch}` : ''}</span>` : `<span class="arch-name info-det">${lineLabel(d.line)}</span>`}${d.hero ? `<span class="mark uniq-tag">★ ${L('สกิลประจำตัว', 'UNIQUE')}</span>` : ''}${o.star || R.offerChoices(r, o).length > 1 ? '' : `<span class="info-det">${rarityTag(o.v ? o : null)}</span>`}${o.star ? '' : uniqUltTag(d.hero, ultTagHTML(r, o))}</div>
        ${choiceHTML(r, o, i, why, price, poor) || `${up ? (o.star ? starDiff(o.star) : upDiffHTML(up, o)) : ''}
        <div class="offer-desc">${up ? upChipsHTML(up, o) : ''}${chipsHTML({ id: o.id, v: o.v })}${offerPairsHTML(r, o, (b) => offerTip(b, can.has((o.bonus ?? []).indexOf(b))))}</div>
        <button class="buy" data-a="buy" data-i="${i}" ${why ? 'disabled' : ''}>${buyLabel(why, isUp ? (o.star ? L(`เพิ่มดาว ★${o.star}`, `Add star ★${o.star}`) : L('อัปเกรด', 'Upgrade')) : L('ซื้อ', 'Buy'), price, poor)}</button>`}
        </div>
      </div>`;
    });
  const act = activeBonuses(r.skills);
  const rows = r.skills
    .map((k, i) => {
      const t = bonusTotals(r.skills, i, act);
      const row = `<li class="skillrow line-${SKILLS[k.id].line}${rarityOf(k.id, k.v) === 'epic' ? ' row-epic' : ''}${(k.star ?? 0) >= 3 ? ' row-star3' : ''}" data-tip="g:${i}" data-i="${i}" data-sell="${R.sellPrice(k)}" data-sheet="g:${i}" tabindex="0">
        <span class="grip" data-drag="${i}" title="${L('ลากเพื่อย้าย', 'Drag to move')}" aria-hidden="true">⠿</span>
        <span class="sk-no" aria-hidden="true">${i + 1}</span>
        <button class="row-info" data-a="cardInfo" data-i="g:${i}" aria-label="${esc(L(`ดูรายละเอียด ${nodeOf(k).name}`, `${nodeOf(k).name}: details`))}"><span aria-hidden="true">i</span></button>
        <img class="skill-icon" src="${skillIcon(k.id)}" alt=""><div class="sk-text">${skillLine(k, t.on, t.haste, chainDirs(r.skills, i, act))}<span class="sk-tags">${SKILLS[k.id].hero ? ` <span class="mark uniq-tag">★ ${L('สกิลประจำตัว', 'UNIQUE')}</span>` : ''}<span class="info-det">${rarityTag(k.v ? { id: k.id, v: k.v } : null)}</span>${inLine(r.hero, k.id) ? ` <span class="mark ult-aff info-det" title="${esc(L(`skill สายหลักของฮีโร่: ตัวเลขทุกตัว (ตี โล่ ฟื้น ไฟ พิษ ฯลฯ) ×${lineAffinity(r.hero).toFixed(2)}`, `a skill of your hero’s main line: every number (hits, shield, heal, burn, poison …) ×${lineAffinity(r.hero).toFixed(2)}`))}">${L('ถนัด', 'mastery')} +${Math.round((lineAffinity(r.hero) - 1) * 100)}%</span>` : ''}</span></div>
        <div class="sk-btns info-det">
          ${treeBtn(k.id, k.v, null)}
          <button class="ghost mv" data-a="up" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="${L(`เลื่อน ${nodeOf(k).name} ขึ้น`, `Move ${nodeOf(k).name} up`)}">▲</button>
          <button class="ghost mv" data-a="down" data-i="${i}" ${i === r.skills.length - 1 ? 'disabled' : ''} aria-label="${L(`เลื่อน ${nodeOf(k).name} ลง`, `Move ${nodeOf(k).name} down`)}">▼</button>
          <button class="sell${sellDrop(r, i) ? ' sell-warn' : ''}" data-a="sell" data-i="${i}"${sellDrop(r, i) ? ` title="${esc(sellDrop(r, i))}"` : ''}>${L('ขาย', 'Sell')} +${R.sellPrice(k)}${sellDrop(r, i) ? ` <small>${esc(sellDrop(r, i))}</small>` : ''}</button>
        </div>
      </li>`;
      const gap = i < r.skills.length - 1 ? gapHTML(r.skills, i, act) : '';
      return row + gap;
    })
    .join('');
  const empty = `<li class="skillrow emptyslot"><span class="muted">${L('ช่องว่าง: ซื้อ skill จากร้าน', 'Empty slot: buy a skill from the shop')}</span></li>`.repeat(Math.max(0, slots - r.skills.length));
  const inc = r.lastIncome;
  const nLocked = r.shop.filter((_, i) => R.isLocked(r, i)).length;
  resetHints();
  const nOwn = r.skills.length;
  const nPick = pickForMeOn(r) ? planPicks(r, tipIds).steps.length : 0;
  const wide = wideShop();
  // the next-step line: its own row under the bunny; on a wide screen beside the bunny (the room goes to the cards)
  const nextStep = nextStepHTML(r, r.shop.some((o) => !!o && tipIds.includes(o.id)));
  // the fight bar: under the hero on a phone / sideways phone; on a wide screen its own grid cell on the skill row's
  // line, so Fight sits right beside your skills (UI audit 2026-12-10: Fight sat far from the shop)
  const fightBar = `<div class="sv-fight">
      ${fightWait ? findingBtn() : `<button class="primary fightbtn" data-a="fight" ${busy || !r.skills.length ? 'disabled' : ''}>⚔ <span class="info-det">${L('สู้วันที่', 'Fight day')} ${r.day}</span><span class="info-simp fb-word">${L('สู้!', 'FIGHT')}</span>${kbd('Space')} <small class="info-det">${L('แพ้เสียเลือด', 'a loss costs')} ${R.damageFor(r.day)}${L('', ' HP')}</small><small class="fb-lose">${L(`แพ้ = −${R.damageFor(r.day)} เลือด`, `a loss = −${R.damageFor(r.day)} HP`)}</small><span class="info-simp fb-risk" title="${esc(L(`วันที่ ${r.day} · แพ้เสียเลือด ${R.damageFor(r.day)}`, `Day ${r.day} · a loss costs ${R.damageFor(r.day)} HP`))}">−${R.damageFor(r.day)}❤</span>${r.skills.length < R.slotsOf(r) && !(r.relics ?? []).includes('lonewolf') ? `<small class="warn-empty">${L(`ช่อง skill ว่าง ${R.slotsOf(r) - r.skills.length} ช่อง`, `${R.slotsOf(r) - r.skills.length} empty skill slot(s)`)}${r.gold >= 3 ? L(` · ยังมีเงิน ${r.gold}`, ` · ${r.gold} gold left`) : ''}</small>` : ''}${R.slotsFor(r.day) > R.slotsFor(r.day - 1) && r.day > 1 ? `<small class="slot-up">${L('วันนี้ได้ช่อง skill +1', 'New today: +1 skill slot')}</small>` : ''}</button>`}
      <button class="ghost" data-a="town" aria-label="${L('กลับเมือง', 'Back to town')}" title="${L('กลับเมือง', 'Back to town')}">🏠</button>
      ${chainOn() && r.day > 1 ? `<button class="ghost small" data-a="chainLast" title="${esc(L('ดูไฟต์ล่าสุดของรอบนี้อีกครั้ง (ดูได้จนจบรอบ)', 'Watch the last fight of this run again (until the run is over)'))}">▶ ${L('ไฟต์ล่าสุด', 'Last fight')}</button>` : ''}
      ${rerollHTML(r, 'fb-reroll')}
      ${pickForMeHTML(r, nPick, 'fb-pick')}
      <div class="sell-drop" aria-hidden="true"><i class="coin-ico"></i><span class="sd-t">${L('ลากมาขาย', 'Drop to sell')}</span><b class="sd-amt"></b></div>
    </div>`;
  // One screen, no page scroll: the hero on the left, the bunny's stall (cards) beside it. Wide: the skill row and the
  // fight bar under the cards, the full list a sheet (List ▴). Sideways phone: the list in a drawer at the right edge.
  return `<div class="shopv shop2${wide ? ' shop-wide' : ''}${drawerOpen ? ' drawer-open' : ''}">
  ${hudHTML(r, streakText(r.streak), `${hdrGearHTML()}<button class="small ghost cx-hud" data-codex="run" title="${esc(L('คู่มือ', 'Codex'))}" aria-label="${esc(L('เปิดคู่มือ', 'Open the codex'))}">📖</button>${concedeHTML()}`, goldPillHTML(r.gold), DS.sizeText(DS.dayMinutes()), DE.eventCardHTML('run', cleanEvent(r.event)), homeCornerHTML())}
  ${runPathHTML(r, DS.dayMinutes())}
  <aside class="sv-side">
    ${stageSlot(true, 'sv-slot')}
    <div class="sv-hero glass">
      <div class="svh-name"><b>${hero.name}</b> <span class="tag">${lineLabel(hero.line)}</span></div>
      <p class="sv-sub info-det">${L('วันนี้ได้', 'Today')} +${inc.base}${inc.bonus ? L(` และโบนัส +${inc.bonus}`, ` and bonus +${inc.bonus}`) : ''} · ${hero.passive}</p>
      <p class="sv-sub sv-size">${DS.dayLine(r.day, r.wins, DS.dayMinutes(), R.winTargetOf(r))}</p>
      <div class="sv-sub sv-ult">${ultProgressHTML(r)}</div>${relicsHTML(r.relics)}${D.markCountHTML(r.skills, r.wishMarks ?? 0)}
    </div>
    <div class="mm-scout-slot sv-scout"></div>
    ${wide ? '' : fightBar}
  </aside>

  <div class="stall-wrap">
    <section class="sv-sec sv-shop stall">
      <div class="stall-awning" aria-hidden="true"></div>
      <div class="sv-h stall-head">
        ${keeperHTML(r)}
        ${wide ? nextStep : ''}
        <div class="stall-tools">${goldPillHTML(r.gold)}
          ${pickForMeHTML(r, nPick)}${rerollHTML(r)}</div>
      </div>
      ${wide ? '' : nextStep}
      <p class="sv-note info-det">${holdToBuy() ? L('<b>กดค้าง</b>ที่การ์ดเพื่อซื้อ', '<b>Hold</b> a card to buy it') : L('<b>แตะ</b>การ์ดเพื่อซื้อ (เข้าช่องท้าย) · ลากลงรายการเพื่อเลือกช่อง', '<b>Tap</b> a card to buy it (goes last) · drag it into your list to pick the spot')} · ${L('การ์ด <b>▲</b> = อัปเกรด', 'a <b>▲</b> card = an upgrade')} · 🔓 ${L('ล็อกไว้ถึงพรุ่งนี้ฟรี', 'lock until tomorrow for free')}${nLocked ? L(` (ล็อกอยู่ ${nLocked})`, ` (${nLocked} locked)`) : ''}${finePointer() ? ` · ${L('คีย์ลัด: <kbd>1</kbd>–<kbd>5</kbd> ซื้อ <kbd>R</kbd> สุ่ม <kbd>Space</kbd> สู้', 'keys: <kbd>1</kbd>–<kbd>5</kbd> buy, <kbd>R</kbd> reroll, <kbd>Space</kbd> fight')}` : ''}</p>
      ${tipLineHTML(r)}
      ${shopPagesHTML([...shop.filter(Boolean), slotCard(r), wishCard(r)])}
    </section>

    <aside class="sv-drawer" id="sv-drawer" aria-label="${esc(L('skill ของฉัน', 'My skills'))}">
      ${slotRowHTML(r)}
      <button class="peek-tab" data-a="drawer" aria-expanded="${drawerOpen}" aria-controls="sv-drawer" title="${esc(L('skill ของฉัน', 'My skills'))}">
        <span class="pt-n">${nOwn}/${slots}</span>
        ${r.skills.map((k) => `<img class="pt-ico line-${SKILLS[k.id].line}" src="${skillIcon(k.id)}" alt="">`).join('')}
        ${Array.from({ length: Math.max(0, slots - nOwn) }, () => '<i class="pt-empty" aria-hidden="true"></i>').join('')}
        ${act.length ? `<span class="pt-link">🔗${act.length}</span>` : ''}
        <span class="pt-arrow" aria-hidden="true">◂</span>
      </button>
      <div class="drawer-body"${drawerOpen ? '' : ' inert'}>
      <section class="sv-sec sv-mine">
        <div class="sv-h"><h3>${L('skill ของคุณ', 'Your skills')} <span class="sv-count">${nOwn}/${slots}</span></h3>
          <span class="sv-hint">${act.length ? `🔗 ${act.length}` : ''}</span>
          <button class="small ghost drawer-x" data-a="drawer" aria-label="${esc(L('ปิด', 'Close'))}">✕</button></div>
        ${chainPanelHTML(r.skills, act)}
        ${r.skills.length >= 2 ? coachLine('order', '↕', L('<b>ลาก ⠿</b> สลับลำดับ: skill ที่อยู่ติดกันเปิด 🔗 โบนัสให้กัน', '<b>Drag ⠿</b> to reorder: neighbours switch on each other’s 🔗 bonus')) : ''}
        <p class="sv-note info-det">${L(
          'ลาก <b>⠿</b> เพื่อจัดลำดับ (หรือกด ▲▼): skill ที่อยู่ติดกัน (บน/ล่าง) เปิด 🔗 โบนัสเชื่อมต่อของกันและกัน · ถ้าครบเวลาพร้อมกัน ตัวบนทำงานก่อน',
          'Drag <b>⠿</b> to reorder (or press ▲▼): skills next to each other (above/below) switch on each other’s 🔗 connect bonuses · when two are ready at once, the upper one goes first',
        )}</p>
        <div class="list-wrap">
          <ol class="skilllist">${rows}${empty}</ol>
          <div class="tl info-det" aria-label="${L('ลำดับการทำงาน', 'Firing order')}">
            <div class="tl-h"><b>${L(`⏱ ใครทำงานก่อน: ${TIMELINE_SECS} วิแรก`, `⏱ Who goes first: the first ${TIMELINE_SECS}s`)}</b>
              <span class="tl-legend"><i class="tl-dot own"></i> ${L('ครบคูลดาวน์', 'cooldown ready')} <i class="tl-dot trig">⚡</i> ${L('โบนัสสั่งให้ทำงานตาม', 'fired by a bonus')}</span></div>
            <div id="timeline">${timelineHTML(R.toBuild(r).skills, r.hero)}</div>
            <p class="tl-foot">${L(
              'จำลองด้วยระบบสู้จริง กับหุ่นซ้อมที่ไม่ตีกลับ · ถ้าศัตรูแช่แข็งหรือทำให้ช้า skill จะทำงานช้ากว่านี้',
              'Run by the real fight engine against a dummy that never hits back · enemy freezes and slows make skills fire later than this',
            )}</p>
          </div>
        </div>
      </section>
      <div class="sell-jar" aria-label="${L('โหลขาย: ลาก skill มาวางที่นี่เพื่อขาย', 'Sell jar: drag a skill here to sell it')}">
        <span class="jar-ico" aria-hidden="true"><i class="coin-ico"></i><i class="coin-ico"></i><i class="coin-ico"></i></span>
        <span class="jar-t">${L('ลากมาขาย', 'Drop to sell')}</span><b class="jar-amt"></b>
      </div>
      </div>
    </aside>
  </div>
  ${wide ? fightBar : ''}
  ${daySplashHTML(r)}
  </div>`;
}

/** shop pages: 6 cards (3 x 2) each; the page you were on is kept across re-renders (buying, locking) */
const PAGE_SIZE = 6;
let shopPage = 0;
function shopPagesHTML(cards: string[]) {
  const pages: string[][] = [];
  // phone upright: a carousel, one big card per page (the neighbours peek in at the edges, shop3.css)
  const size = phoneShop() ? 1 : shortShop() || rowShop() ? PAGE_SIZE / 2 : PAGE_SIZE;
  for (let k = 0; k < cards.length; k += size) pages.push(cards.slice(k, k + size));
  shopPage = Math.min(shopPage, pages.length - 1);
  const n = pages.length;
  return `<div class="shop-pager${n > 1 ? ' paged' : ''}${size === 1 ? ' carousel' : ''}">
    <div class="shop" data-pages="${n}">${pages.map((pg, k) => `<div class="shop-page${k === shopPage ? ' cur' : ''}" data-page="${k}" aria-label="${esc(L(`หน้า ${k + 1} จาก ${n}`, `Page ${k + 1} of ${n}`))}">${pg.join('')}</div>`).join('')}</div>
    ${n > 1 && size === 1 ? `<div class="pg-bar" role="scrollbar" aria-orientation="horizontal" aria-label="${esc(L('เลื่อนดูการ์ด', 'Scroll the cards'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i class="pg-thumb"></i></div>` : ''}
    ${n > 1 && size !== 1 ? `<div class="pg-nav">
      <button class="pg-btn" data-a="shopPage" data-i="-1" aria-label="${esc(L('หน้าก่อน', 'Previous page'))}">‹</button>
      <span class="pg-dots">${pages.map((_, k) => `<button class="pg-dot${k === shopPage ? ' on' : ''}" data-a="shopPageTo" data-i="${k}" aria-label="${esc(L(`หน้า ${k + 1}`, `Page ${k + 1}`))}"></button>`).join('')}</span>
      <button class="pg-btn" data-a="shopPage" data-i="1" aria-label="${esc(L('หน้าถัดไป', 'Next page'))}">›</button>
    </div>` : ''}
  </div>`;
}
/** scroll the card strip to page k (smooth unless instant) and light its dot */
function goShopPage(k: number, instant = false) {
  const strip = $panel.querySelector<HTMLElement>('.shop2 .stall .shop');
  if (!strip) return;
  const n = Number(strip.dataset.pages ?? 1);
  shopPage = Math.max(0, Math.min(n - 1, k));
  strip.scrollTo({ left: pageLeft(strip, shopPage), behavior: instant || reducedMotion() ? 'auto' : 'smooth' });
  paintShopDots();
}
/** scroll position that puts page k where it snaps (start of the strip, or centred in a carousel) */
function pageLeft(strip: HTMLElement, k: number) {
  const pg = strip.querySelectorAll<HTMLElement>('.shop-page')[k];
  if (!pg) return 0;
  const centre = strip.closest('.carousel') !== null;
  return Math.max(0, pg.offsetLeft - (centre ? (strip.clientWidth - pg.offsetWidth) / 2 : 0));
}
/** the page nearest to the strip's current scroll */
function nearestPage(strip: HTMLElement) {
  let best = 0;
  let d = Infinity;
  strip.querySelectorAll<HTMLElement>('.shop-page').forEach((_, k) => {
    const dk = Math.abs(pageLeft(strip, k) - strip.scrollLeft);
    if (dk < d) [best, d] = [k, dk];
  });
  return best;
}
function paintShopDots() {
  $panel.querySelectorAll<HTMLElement>('.shop2 .pg-dot').forEach((d, k) => d.classList.toggle('on', k === shopPage));
  // carousel: the card in the middle is full size, its neighbours shrink and dim a little (shop3.css)
  $panel.querySelectorAll<HTMLElement>('.shop2 .shop-page').forEach((p, k) => p.classList.toggle('cur', k === shopPage));
}
/** after a render: back to the page you were on; swiping / scrolling the strip updates the dots */
function bindShopPages() {
  const strip = $panel.querySelector<HTMLElement>('.shop2 .stall .shop');
  if (!strip) return;
  goShopPage(shopPage, true);
  bindShopBar(strip);
  bindLongPressPan(strip);
  if (!once(strip, 'pages')) return; // the same strip after a patch: already listening
  let t = 0;
  strip.addEventListener('scroll', () => {
    clearTimeout(t);
    t = window.setTimeout(() => {
      const k = nearestPage(strip);
      if (k !== shopPage) {
        shopPage = k;
        paintShopDots();
      }
    }, 80);
  }, { passive: true });
}

/**
 * The phone's carousel: a scrollbar under the cards instead of page dots (owner 2026-12-15: no snapping to a card, drag
 * the bar left and right). The thumb shows where the strip is; dragging it (or pressing the track) scrolls the strip.
 */
/**
 * The phone's carousel after a long press: Android ends the browser's own scroll for a touch once it counts as a long
 * press (owner 2026-12-15: "touch a card, it highlights, then it will not drag"). A long press on a card does nothing
 * else here (no menu, no details: the ⓘ has them), and from then on this moves the strip with the finger itself.
 */
function bindLongPressPan(strip: HTMLElement) {
  if (!strip.closest('.carousel') || !once(strip, 'lpan')) return;
  let x = 0;
  let pan: { x: number; left: number } | null = null;
  strip.addEventListener('touchstart', (e) => {
    pan = null;
    x = e.touches[0]?.clientX ?? 0;
  }, { passive: true });
  strip.addEventListener('touchmove', (e) => {
    x = e.touches[0]?.clientX ?? x;
    if (pan) strip.scrollLeft = pan.left - (x - pan.x);
  }, { passive: true });
  const end = () => (pan = null);
  strip.addEventListener('touchend', end, { passive: true });
  strip.addEventListener('touchcancel', end, { passive: true });
  strip.addEventListener('contextmenu', (e) => {
    if (!phoneShop()) return;
    e.preventDefault();
    e.stopPropagation(); // not the shop's long press (the details sheet)
    pan = { x, left: strip.scrollLeft };
  });
}

/** watches the carousel bar's width (the thumb's size follows it) */
let barSize: ResizeObserver | null = null;
function bindShopBar(strip: HTMLElement) {
  const bar = strip.parentElement?.querySelector<HTMLElement>('.pg-bar');
  const thumb = bar?.querySelector<HTMLElement>('.pg-thumb');
  if (!bar || !thumb) return;
  // the browser moves the thumb with the scroll itself (shop3.css animation-timeline): the script only sizes it
  const native = typeof CSS !== 'undefined' && CSS.supports('animation-timeline: scroll()');
  let raf = 0;
  let size = '';
  const paint = () => {
    raf = 0;
    const max = strip.scrollWidth - strip.clientWidth;
    const track = bar.clientWidth;
    const w = Math.max(36, (strip.clientWidth / Math.max(1, strip.scrollWidth)) * track);
    const f = max > 0 ? strip.scrollLeft / max : 0;
    const key = `${w}|${track}`;
    if (key !== size) {
      size = key;
      thumb.style.width = `${w}px`;
      thumb.style.setProperty('--run', `${track - w}px`);
    }
    if (!native) thumb.style.transform = `translate3d(${f * (track - w)}px, 0, 0)`;
    bar.setAttribute('aria-valuenow', String(Math.round(f * 100)));
  };
  paint();
  // the sizes change with the window; the position (no native timeline) and the value with the scroll, once a frame
  if (once(strip, 'bar')) strip.addEventListener('scroll', () => (raf ||= requestAnimationFrame(paint)), { passive: true });
  barSize?.disconnect(); // one watcher: a redraw brings a new bar
  barSize = new ResizeObserver(() => paint());
  barSize.observe(bar);
  if (!once(bar, 'bar')) return;
  bar.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    const tb = thumb.getBoundingClientRect();
    const onThumb = ev.clientX >= tb.left && ev.clientX <= tb.right;
    // held by the thumb: it keeps the spot it was taken by; the track: the thumb centres on the finger
    const grab = onThumb ? ev.clientX - tb.left : tb.width / 2;
    bar.classList.add('held');
    const to = (x: number) => {
      const bb = bar.getBoundingClientRect();
      const span = bb.width - tb.width;
      const f = span > 0 ? Math.max(0, Math.min(1, (x - bb.left - grab) / span)) : 0;
      strip.scrollLeft = f * (strip.scrollWidth - strip.clientWidth);
    };
    to(ev.clientX);
    try {
      bar.setPointerCapture(ev.pointerId);
    } catch {
      /* the pointer is already gone */
    }
    const move = (m: PointerEvent) => m.pointerId === ev.pointerId && to(m.clientX);
    const up = (u: PointerEvent) => {
      if (u.pointerId !== ev.pointerId) return;
      bar.classList.remove('held');
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  });
}

/** the skills drawer in the shop is open (it opens after a buy and from "My skills"; closes on ✕ / Esc / next day) */
let drawerOpen = false;
/**
 * Closed with its button (✕ or the tab) while the pointer is over it: the drawer slides out from under the pointer,
 * the browser reports the pointer "over" the drawer again and the mouse peek would reopen it at once. Hover cannot
 * reopen it for a moment after (a time, not a flag: nothing has to reset it when the shop re-renders or closes).
 */
let peekBlockedUntil = 0;
const PEEK_BLOCK_MS = 600;
/** what the shop bunny says (set by the last action; '' = a line for the moment) */
let keeperLine = '';
let keeperMood: '' | 'happy' | 'sad' | 'talk' = '';
const pickOne = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

/** The shop bunny: an original little shopkeeper (cap with a moon, apron with a coin) and a speech bubble. */
function keeperHTML(r: R.RunState) {
  const line =
    keeperLine ||
    (r.gold < 3
      ? L('เงินเหลือน้อยแล้ว ไปลุยเลยไหม?', 'Running low on gold. Ready to fight?')
      : r.day === 1 && !r.skills.length
        ? holdToBuy()
          ? L('ยินดีต้อนรับ! กดค้างที่การ์ดเพื่อซื้อนะ', 'Welcome! Hold a card to buy it~')
          : L('ยินดีต้อนรับ! เลื่อนดูการ์ด แล้วกด "ซื้อ" นะ', 'Welcome! Swipe through the cards and tap Buy~')
        : pickOne([L('ของใหม่มาแล้วจ้า', 'Fresh skills today~'), L('เลือกดูได้เลย!', 'Take your pick!'), L('วันนี้ลดราคา... ล้อเล่น!', 'Big sale today... kidding!')]));
  const mood = keeperMood;
  keeperLine = '';
  keeperMood = '';
  return `<div class="keeper${mood ? ` k-${mood}` : ''}">
    <svg class="keeper-bun" viewBox="0 0 120 120" aria-hidden="true">
      <g class="kb-ear kb-ear-l"><ellipse cx="44" cy="30" rx="11" ry="27" fill="#fffaf4" stroke="#3a2b48" stroke-width="3"/><ellipse cx="44" cy="32" rx="5" ry="18" fill="#ffc2d3"/></g>
      <g class="kb-ear kb-ear-r"><ellipse cx="76" cy="32" rx="11" ry="25" fill="#fffaf4" stroke="#3a2b48" stroke-width="3" transform="rotate(18 76 52)"/><ellipse cx="77" cy="34" rx="5" ry="16" fill="#ffc2d3" transform="rotate(18 76 52)"/></g>
      <path d="M30 120 C30 96 42 86 60 86 C78 86 90 96 90 120 Z" fill="#8fc7ff" stroke="#3a2b48" stroke-width="3"/>
      <path d="M44 92 L76 92 L72 120 L48 120 Z" fill="#fff3e2" stroke="#3a2b48" stroke-width="2.5"/>
      <circle cx="60" cy="106" r="6" fill="#ffd166" stroke="#3a2b48" stroke-width="2"/><text x="60" y="109.5" font-size="8" text-anchor="middle" fill="#3a2b48" font-weight="700">$</text>
      <ellipse cx="60" cy="66" rx="30" ry="25" fill="#fffaf4" stroke="#3a2b48" stroke-width="3"/>
      <path d="M36 50 Q60 30 84 50 L84 54 Q60 44 36 54 Z" fill="#6b5ec4" stroke="#3a2b48" stroke-width="2.5"/>
      <path d="M80 52 Q94 52 96 58 Q86 58 80 56 Z" fill="#6b5ec4" stroke="#3a2b48" stroke-width="2"/>
      <path d="M57 41 a4 4 0 1 0 5 5 a3 3 0 1 1 -5 -5" fill="#ffd166"/>
      <g class="kb-eyes"><ellipse cx="50" cy="66" rx="3.4" ry="4.4" fill="#3a2b48"/><ellipse cx="70" cy="66" rx="3.4" ry="4.4" fill="#3a2b48"/>
        <circle cx="51.2" cy="64.4" r="1.2" fill="#fff"/><circle cx="71.2" cy="64.4" r="1.2" fill="#fff"/></g>
      <ellipse cx="43" cy="74" rx="5" ry="3" fill="#ffb3c8" opacity="0.8"/><ellipse cx="77" cy="74" rx="5" ry="3" fill="#ffb3c8" opacity="0.8"/>
      <path d="M55 74 Q57.5 77 60 74 Q62.5 77 65 74" fill="none" stroke="#3a2b48" stroke-width="2" stroke-linecap="round"/>
      <ellipse cx="38" cy="112" rx="8" ry="6" fill="#fffaf4" stroke="#3a2b48" stroke-width="2.5"/><ellipse cx="82" cy="112" rx="8" ry="6" fill="#fffaf4" stroke="#3a2b48" stroke-width="2.5"/>
    </svg>
    <p class="keeper-say" aria-live="polite">${esc(line)}</p>
  </div>`;
}

/** say something now, without a re-render (hold hints, "can't buy that") */
function keeperSayNow(text: string, mood: 'happy' | 'sad' | 'talk' = 'talk') {
  const k = $panel.querySelector<HTMLElement>('.keeper');
  const say = k?.querySelector<HTMLElement>('.keeper-say');
  if (!k || !say) return;
  say.textContent = text;
  k.classList.remove('k-happy', 'k-sad', 'k-talk');
  void k.offsetWidth;
  k.classList.add(`k-${mood}`);
}

// ---------- day splash: a short "Day N" card between days (hearts, wins, gold earned, what is new) ----------
const SPLASH_KEY = 'mochi.daySplash';
function splashSeen(r: R.RunState) {
  try {
    return sessionStorage.getItem(SPLASH_KEY) === `${r.id}:${r.day}`;
  } catch {
    return false;
  }
}
function markSplash(r: R.RunState) {
  try {
    sessionStorage.setItem(SPLASH_KEY, `${r.id}:${r.day}`);
  } catch {
    /* storage blocked: it may show again after a reload */
  }
}
let splashTimer = 0;
/** how long the day card stays before it fades out by itself */
const SPLASH_MS = 2200;
/** the one time it carries the "you can stop after any fight" line */
const SPLASH_HINT_MS = 5000;
/**
 * The day card (or ''): once per run day, on the first screen of the day (shop or relic), never during the tutorial.
 * A small card at the top that fades out by itself and never blocks the shop (design board "Day"): yesterday's
 * result and the hearts it cost, the gold earned, and what is special today / tomorrow. A tap closes it at once.
 */
function daySplashHTML(r: R.RunState) {
  if (splashSeen(r) || document.querySelector('.gd-root')) return '';
  markSplash(r);
  const inc = r.lastIncome;
  const gold = inc.base + inc.bonus;
  const y = r.log.find((e) => e.day === r.day - 1);
  const lost = y && !y.won && !y.draw ? R.damageFor(r.day - 1) : 0;
  const opp = y?.opp ? esc(displayName(y.opp)) : '';
  const yLine = !y
    ? ''
    : y.won
      ? L(`เมื่อวาน ชนะ${opp ? ` ${opp}` : ''}!`, `Yesterday: you beat${opp ? ` ${opp}` : ' them'}!`)
      : y.draw
        ? L(`เมื่อวาน เสมอ${opp ? ` กับ ${opp}` : ''} · ไม่เสียเลือด`, `Yesterday: a draw${opp ? ` with ${opp}` : ''} · no HP lost`)
        : L(`เมื่อวาน แพ้${opp ? ` ${opp}` : ''} <b class="ds-neg">−${lost} เลือด</b>`, `Yesterday: lost${opp ? ` to ${opp}` : ''} <b class="ds-neg">−${lost} HP</b>`);
  const today = [
    R.slotsFor(r.day) > R.slotsFor(r.day - 1) && r.day > 1 ? L('วันนี้ ช่อง skill +1', 'Today: +1 skill slot') : '',
    r.phase === 'relic' ? L('🎁 วันนี้ เลือกของวิเศษ 1 ชิ้น', '🎁 Today: pick a relic') : '',
    r.day === rulesOf(r).lv3Day ? L('วันนี้ อัปเกรด Lv3 ได้แล้ว', 'Today: Lv3 upgrades open') : '',
    r.day === rulesOf(r).starDay ? L('วันนี้ การ์ดดาว ★ เริ่มมา', 'Today: ★ star cards start') : '',
    r.day === rulesOf(r).lateDay ? L('วันนี้ ร้านเน้นอัปเกรดของที่มี', 'Today: the shop leans to upgrades') : '',
  ].filter(Boolean);
  const tmr = dayNewsList(r, r.day + 1).join(' · ');
  // a new run's first shop, once per player: a run is day-sized (the card stays longer that one time, to be read)
  const stopHint = r.day === 1 && !r.log.length && !DS.stopHintSeen();
  if (stopHint) DS.stopHintDone();
  const ms = stopHint ? SPLASH_HINT_MS : SPLASH_MS;
  const rows = [
    yLine ? `<li class="${y?.won ? 'won' : y?.draw ? '' : 'lost'}"><i aria-hidden="true">${y?.won ? '★' : '♥'}</i><span>${yLine}</span></li>` : '',
    ...today.map((t) => `<li><i aria-hidden="true">✦</i><span>${esc(t)}</span></li>`),
    tmr ? `<li class="tmr"><i aria-hidden="true">🌙</i><span>${esc(L(`พรุ่งนี้ (วันที่ ${r.day + 1}): ${tmr}`, `Tomorrow (day ${r.day + 1}): ${tmr}`))}</span></li>` : '',
    stopHint ? `<li class="ds-stop"><i aria-hidden="true">🏠</i><span>${esc(DS.stopHintText())}</span></li>` : r.day === 1 ? `<li><i aria-hidden="true">✦</i><span>${L('ขอให้โชคดี!', 'Good luck!')}</span></li>` : '',
  ].filter(Boolean);
  clearTimeout(splashTimer);
  splashTimer = window.setTimeout(() => closeSplash(), ms);
  return `<div class="day-splash" role="status" aria-live="polite">
    <div class="ds-card" data-a="splashClose" data-key="Enter Space Escape" style="--ds-ms:${ms}ms">
      <div class="ds-head">
        <i class="ds-moon" aria-hidden="true"></i>
        <div class="ds-title"><b class="ds-day">${L('วันที่', 'Day')} ${r.day}</b>
          <small>${L(`ชนะ ${r.wins} · แพ้ ${r.losses} · เลือด ${r.hp}/${R.startHpOf(r)}`, `${r.wins} won · ${r.losses} lost · HP ${r.hp}/${R.startHpOf(r)}`)}</small></div>
        ${gold ? `<span class="ds-gold">${COIN_I}<b>+${gold}</b></span>` : ''}
      </div>
      ${rows.length ? `<ul class="ds-list">${rows.join('')}</ul>` : ''}
      <i class="ds-time" aria-hidden="true"></i>
    </div>
  </div>`;
}
function closeSplash() {
  clearTimeout(splashTimer);
  const el = $panel.querySelector<HTMLElement>('.day-splash');
  if (!el || el.classList.contains('out')) return;
  el.classList.add('out');
  setTimeout(() => el.remove(), 320);
}

/**
 * The shop panel scrolls on its own (phones held sideways show one row of cards): while there is more below,
 * a "▼ more cards" tab sits at its bottom edge, so a cut-off card reads as "scroll", not as "that is all".
 */
function watchMoreBelow() {
  const sec = $panel.querySelector<HTMLElement>('.sv-shop');
  if (!sec) return;
  let tab = sec.querySelector<HTMLButtonElement>('.more-below');
  if (!tab) {
    tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'more-below';
    tab.dataset.sfx = 'none';
    tab.textContent = L('▼ การ์ดอีก', '▼ More');
    tab.addEventListener('click', () => sec.scrollBy({ top: sec.clientHeight * 0.8, behavior: 'smooth' }));
    // in the shop's header row, next to the reroll: never over a card's buy button
    (sec.querySelector('.sv-h') ?? sec).appendChild(tab);
  }
  const t = tab;
  const paint = () => t.classList.toggle('on', sec.scrollHeight - sec.scrollTop - sec.clientHeight > 24);
  if (once(sec, 'moreBelow')) sec.addEventListener('scroll', paint, { passive: true });
  paint();
}

/** "You still have gold": the buyable cards glow, the first scrolls into view, the fight button says press again. */
function nudgeBuy(idx: number[]) {
  const cards = idx.map((i) => $panel.querySelector<HTMLElement>(`.card.offer[data-tip="s:${i}"]`)).filter((c): c is HTMLElement => !!c);
  cards.forEach((c) => {
    c.classList.remove('nudge');
    void c.offsetWidth; // restart the animation
    c.classList.add('nudge');
  });
  // a line at the top of the shop (the fight button is too small on a phone held sideways to carry it)
  const shop = $panel.querySelector('.sv-shop .sv-h');
  if (shop && !$panel.querySelector('.nudge-note'))
    shop.insertAdjacentHTML('afterend', `<p class="tip-line nudge-note">🪙 ${L(`ยังมีเงิน ${run!.gold} ซื้อได้อีก ${idx.length} ใบ (ใบที่เรืองแสง) · กดสู้อีกครั้งถ้าจะสู้เลย`, `${run!.gold} gold left: ${idx.length} glowing card(s) you can buy · press Fight again to fight anyway`)}</p>`);
  $panel.querySelector('.sv-shop')?.scrollTo({ top: 0, behavior: 'smooth' });
  sfx('click', { force: true });
}

/** After a loss: the advised skills that are not in today's shop, with a nudge to reroll (none listed if all are there). */
function tipLineHTML(r: R.RunState) {
  if (!tipIds.length) return '';
  const missing = tipIds.filter((id) => SKILLS[id] && !r.shop.some((o) => o?.id === id));
  if (missing.length < tipIds.length) return ''; // at least one advised card is here, and it glows
  const nm = missing.slice(0, 2).map((id) => SKILLS[id].name).join(L(' หรือ ', ' or '));
  return `<p class="tip-line">💡 ${L(`ไฟต์ที่แล้วแนะนำ ${esc(nm)} แต่ร้านวันนี้ไม่มี · ลอง 🎲 สุ่มใหม่ หรืออัป skill ที่มีอยู่`, `Last fight suggested ${esc(nm)}, not in today's shop · try 🎲 reroll, or level up what you have`)}</p>`;
}

/** Give up the whole run. Shown in the top bar of the shop and during your own fights. */
function concedeHTML() {
  if (!run || run.phase === 'won' || run.phase === 'dead') return '';
  return confirmConcede
    ? `<span class="concede-box"><span class="concede-ask">${L('ยอมแพ้แล้วรอบนี้จะจบทันที แน่ใจไหม?', 'Giving up ends this run right away. Are you sure?')}</span>
       <button class="small danger" data-a="concedeYes" data-key="Enter">${L('ยืนยันยอมแพ้', 'Yes, give up')}</button>
       <button class="small ghost" data-a="concedeNo" data-key="Escape">${L('ไม่ เล่นต่อ', 'No, keep playing')}</button></span>`
    : `<button class="small concede-btn" data-a="concede">${L('🏳 ยอมแพ้', '🏳 Give up')}</button>`;
}

function renderFighting() {
  wireHud();
  const h = fightHudHTML();
  // the run strip at the top (the site header is hidden during a fight): the numbers from before this fight,
  // so the bar does not give the result away
  let top = `<b>${L('รีเพลย์', 'Replay')}</b>`;
  if (view === 'fighting' && run && last) {
    const wins = Math.max(0, run.wins - (last.won ? 1 : 0));
    const hearts = lastHearts;
    const stars = Array.from({ length: R.winTargetOf(run) }, (_, i) => `<i class="${i < wins ? 'on' : ''}"></i>`).join('');
    top = `${MM.modeBadgeHTML(MM.runModeOf(run))}<span class="fv-day">${L('วันที่', 'Day')} ${lastDay}</span>
      <span class="fv-stars" role="img" aria-label="${esc(L(`ชนะ ${wins} จาก ${R.winTargetOf(run)}`, `${wins} of ${R.winTargetOf(run)} wins`))}">${stars}<small>${wins}/${R.winTargetOf(run)}</small></span>
      <span class="fv-hearts" aria-label="${esc(L(`หัวใจ ${hearts} จาก ${R.startHpOf(run)}`, `Hearts ${hearts} of ${R.startHpOf(run)}`))}">❤ ${hearts}/${R.startHpOf(run)}</span>`;
  }
  // the Arena: only the arena, full screen (Back or Space goes to the result)
  if (hexShow) return hexArenaHTML(hexShow);
  const ctl = view === 'fighting' && confirmConcede
    ? `<div class="fv-ctl fv-ctl-ask">${concedeHTML()}</div>`
    : `<div class="fv-ctl">
    ${view === 'fighting' && run && run.phase !== 'won' && run.phase !== 'dead' ? `<button class="fv-cc" data-a="concede" aria-label="${esc(L('ยอมแพ้ทั้งรอบ', 'Give up the run'))}" title="${esc(L('ยอมแพ้ทั้งรอบ', 'Give up the run'))}">🏳</button>` : ''}
    <button class="fv-sp speed-cycle" data-a="speed" data-i="${scene.speed}" aria-label="${esc(L(`ความเร็ว ${scene.speed}x (กดเพื่อเปลี่ยน)`, `Speed ${scene.speed}x (press to change)`))}">▶ ${L('เร็ว', 'Speed')} ${scene.speed}x</button>
    <button class="fv-sk" data-a="skip" data-key="Space Enter">${L('ข้าม »', 'Skip »')}</button>
  </div>`;
  return `<div class="fightv fv2">
  <div class="fv-arena">${stageSlot(false, 'fv-slot')}${h.over}${h.band}
  <details class="fv-logd info-det"><summary>${L('📜 บันทึกการสู้ทั้งหมด', '📜 Full fight log')}</summary><div id="fv-dots" class="fv-dots" aria-live="off"></div><ol id="log" class="log"></ol></details></div>
  <div class="fv-top">${top}${feedbackBtnHTML()}</div>
  ${h.queues}
  ${h.feed}
  ${ctl}
  ${h.card}
  </div>`;
}

const fatigueLabel = (day: number) => {
  const s = (fatigueStart(day) / 10).toFixed(0);
  return L(`เหนื่อยล้า (หลัง ${s} วิ)`, `Fatigue (after ${s}s)`);
};

const PILES = (): { key: keyof BlockStat; name: string; unit: string; help: string }[] => [
  { key: 'd', name: L('ดาเมจ', 'Damage'), unit: '', help: L('ดาเมจที่แต่ละ skill ทำ (รวมส่วนที่โล่ศัตรูกันไว้)', 'Damage each skill dealt (including what enemy shields blocked)') },
  {
    key: 'bf', name: L('บัฟ', 'Buffs'), unit: '',
    help: L('ดาเมจที่บัฟของ skill นั้น (พลังโจมตี รวมพลัง) เพิ่มให้การโจมตีของทุก skill', 'Damage that the skill’s buffs (power, charge) added to the hits of every skill'),
  },
  { key: 'h', name: L('ฟื้นเลือด', 'Healing'), unit: '', help: L('เลือดที่ฟื้นได้จริง', 'HP actually restored') },
  { key: 'sh', name: L('โล่', 'Shield'), unit: '', help: L('โล่ที่ได้รับ', 'Shield gained') },
  { key: 'fz', name: L('แช่แข็ง', 'Freeze'), unit: L(' วิ', 's'), help: L('เวลาที่ศัตรูถูกแช่แข็ง', 'Time the enemy was frozen') },
];

const YOU = '#3987e5';
const FOE = '#d95926';

/**
 * Post-fight "You vs Enemy": mirrored bars per kind of value (you left, enemy right, same scale per row),
 * then where the damage each side took came from, as ranked bars. Hover any bar for the skills behind it.
 */
/** C6: explanation of the fight (headline, facts, why) from side `me`'s point of view. */
function explainHTML(r: CombatResult, x: Explanation, me: 0 | 1) {
  return explainView(x, r.winner === me);
}

function vsSummary(r: CombatResult, builds: [Build, Build], names2: [string, string]) {
  const fmt = (key: keyof BlockStat, v: number) => (key === 'fz' ? (v / 10).toFixed(1) : String(v));
  // damage per skill with thorns reflection split fairly (the sim credits it all to the oldest thorns stack)
  const dmg = [skillDamage(r, builds[0], 0), skillDamage(r, builds[1], 1)];
  const valOf = (side: 0 | 1, key: keyof BlockStat, i: number) => (key === 'd' ? dmg[side][i]?.total ?? 0 : r.stats[side][i]?.[key] ?? 0);
  const breakdown = (side: 0 | 1, key: keyof BlockStat) => {
    const list = (key === 'd' ? dmg[side].map((x) => ({ name: x.name, v: x.total })) : builds[side].skills
      .map((k, i) => ({ name: nodeOf(k).name, v: valOf(side, key, i) })))
      .filter((x) => x.v > 0)
      .sort((a, b) => b.v - a.v);
    return list.length
      ? list.map((x) => `<div class="tt-row"><span>${x.name}</span><b>${fmt(key, x.v)}</b></div>`).join('')
      : `<div class="muted">${L('ไม่มี', 'None')}</div>`;
  };
  const rows = PILES().map((pile) => {
    const tot = ([0, 1] as const).map((side) =>
      pile.key === 'd' ? dmg[side].reduce((n, x) => n + x.total, 0) : r.stats[side].reduce((n, st) => n + (st?.[pile.key] ?? 0), 0),
    );
    if (!tot[0] && !tot[1]) return '';
    const max = Math.max(tot[0], tot[1]);
    const half = (side: 0 | 1) => {
      const pct = max ? (tot[side] / max) * 100 : 0;
      const tip = `<div class="tt-h"><b>${esc(names2[side])}</b> · ${pile.name} ${fmt(pile.key, tot[side])}${pile.unit}</div><div class="muted small">${pile.help}</div>${breakdown(side, pile.key)}`;
      return `<div class="vs-half ${side ? 'r' : 'l'}" data-ttxt="${esc(tip)}">
        <span class="vs-n ${tot[side] > tot[1 - side] ? 'lead' : ''}">${fmt(pile.key, tot[side])}${pile.unit}</span>
        <div class="vs-track"><i style="width:${pct}%;background:${side ? FOE : YOU}"></i></div></div>`;
    };
    return `<div class="vs-row">${half(0)}<div class="vs-label">${pile.name}</div>${half(1)}</div>`;
  }).join('');

  // where the damage each side TOOK came from: the other side's skills (burn and thorns included) + fatigue
  const fatigue = [0, 0];
  for (const e of r.events) if (e.type === 'damage' && e.src === 'fatigue') fatigue[e.side] += e.amount + e.blocked;
  const tookFrom = (side: 0 | 1) => {
    const att = (1 - side) as 0 | 1;
    const list = dmg[att].map((x) => ({ name: x.name, v: x.total })).filter((x) => x.v > 0);
    if (fatigue[side]) list.push({ name: fatigueLabel(r.day), v: fatigue[side] });
    list.sort((a, b) => b.v - a.v);
    const total = list.reduce((n, x) => n + x.v, 0);
    if (!total) return `<p class="muted small">${L('ไม่โดนดาเมจเลย', 'Took no damage')}</p>`;
    const top = list.slice(0, 6);
    const rest = list.slice(6).reduce((n, x) => n + x.v, 0);
    if (rest) top.push({ name: L('อื่นๆ', 'Other'), v: rest });
    const color = att ? FOE : YOU;
    return top
      .map((x) => {
        const pct = Math.round((x.v / total) * 100);
        const fill = x.name === fatigueLabel(r.day) ? '#6b7480' : color;
        return `<div class="rank"><span class="rank-n">${x.name}</span>
          <div class="rank-track"><i style="width:${(x.v / top[0].v) * 100}%;background:${fill}"></i></div>
          <span class="rank-v">${x.v} <small class="muted">${pct}%</small></span></div>`;
      })
      .join('');
  };

  return `<div class="vs">
    <div class="vs-head"><span style="color:${YOU}">■</span> <b>${esc(names2[0])}</b><span class="muted">vs</span><b>${esc(names2[1])}</b> <span style="color:${FOE}">■</span></div>
    ${rows}
    <div class="two took">
      <div><h4>${L(`ดาเมจที่ ${esc(names2[0])} โดน มาจาก`, `Damage ${esc(names2[0])} took came from`)}</h4>${tookFrom(0)}</div>
      <div><h4>${L(`ดาเมจที่ ${esc(names2[1])} โดน มาจาก`, `Damage ${esc(names2[1])} took came from`)}</h4>${tookFrom(1)}</div>
    </div>
    <p class="muted small">${L('ชี้เมาส์ (หรือแตะ) ที่แถบเพื่อดูว่ามาจาก skill ไหน · ดาเมจรวมส่วนที่โล่กันไว้', 'Point at (or tap) a bar to see which skills it came from · damage includes what shields blocked')}</p>
    <details><summary>${L(`ดูราย skill ของ ${esc(names2[0])}`, `Per skill: ${esc(names2[0])}`)}</summary>${statsTable(builds[0], r.stats[0], dmg[0])}</details>
    <details><summary>${L(`ดูราย skill ของ ${esc(names2[1])}`, `Per skill: ${esc(names2[1])}`)}</summary>${statsTable(builds[1], r.stats[1], dmg[1])}</details>
  </div>`;
}

/** Per-skill breakdown table (the table view of the summary). */
function statsTable(b: Build, stats0: BlockStat[], dmg: ReturnType<typeof skillDamage>) {
  // damage column = own hits + burn + a fair share of thorns reflection
  const stats = stats0.map((st, i) => (st ? { ...st, d: dmg[i]?.total ?? st.d } : st));
  const rows = b.skills.map((k, i) => ({ k, st: stats[i] })).filter((x) => x.st);
  const total = rows.reduce((n, x) => n + x.st.d, 0);
  const has = (key: keyof BlockStat) => rows.some((x) => x.st[key] > 0);
  rows.sort((p, q) => q.st.d - p.st.d || q.st.h + q.st.sh - (p.st.h + p.st.sh));
  const top = rows[0];
  const headline =
    top && total > 0
      ? L(
          `<p class="statline"><b>${nodeOf(top.k).name}</b> ทำดาเมจ <b>${Math.round((top.st.d / total) * 100)}%</b> ของทั้งหมด (${top.st.d} จาก ${total})</p>`,
          `<p class="statline"><b>${nodeOf(top.k).name}</b> dealt <b>${Math.round((top.st.d / total) * 100)}%</b> of all damage (${top.st.d} of ${total})</p>`,
        )
      : `<p class="statline muted">${L('ยังไม่ได้ทำดาเมจเลย', 'No damage dealt yet')}</p>`;
  const body = rows
    .map(({ k, st }) => {
      const pct = total ? Math.round((st.d / total) * 100) : 0;
      return `<tr>
        <td class="sk"><span>${nodeOf(k).name} <small>Lv${lvOf(k.v)}</small></span></td>
        <td>${st.c}${st.tc ? ` <small class="muted">+${st.tc} ${L('ต่อ', 'set off')}</small>` : ''}</td>
        <td class="dmg"><div class="bar"><i style="width:${pct}%"></i></div><span>${st.d}</span> <small class="muted">${pct}%</small></td>
        ${has('bd') ? `<td>${st.bd || '·'}</td>` : ''}
        ${has('bf') ? `<td>${st.bf || '·'}</td>` : ''}
        ${has('h') ? `<td>${st.h || '·'}</td>` : ''}
        ${has('sh') ? `<td>${st.sh || '·'}</td>` : ''}
        ${has('fz') ? `<td>${st.fz ? (st.fz / 10).toFixed(1) + L(' วิ', 's') : '·'}</td>` : ''}
      </tr>`;
    })
    .join('');
  return `${headline}<div class="statwrap"><table class="stats-t">
    <tr><th>skill</th><th>${L('ใช้', 'Uses')}</th><th>${L('ดาเมจ', 'Damage')}</th>
      ${has('bd') ? `<th>${L('จากโบนัส🔗', 'From bonus🔗')}</th>` : ''}${has('bf') ? `<th>${L('บัฟเพิ่มดาเมจ', 'Buff damage')}</th>` : ''}${has('h') ? `<th>${L('ฟื้นเลือด', 'Healing')}</th>` : ''}${has('sh') ? `<th>${L('โล่', 'Shield')}</th>` : ''}${has('fz') ? `<th>${L('แช่แข็ง', 'Freeze')}</th>` : ''}</tr>
    ${body}</table></div>`;
}

/** the rank-up ceremony over whatever is on screen; closed with its button, Escape or a tap outside the button */
function showRankUp(m: RU.MoonResult) {
  document.querySelector('.rk-up')?.remove();
  const html = RU.rankUpHTML(m);
  if (!html) return;
  const box = document.createElement('div');
  box.innerHTML = html;
  const el = box.firstElementChild as HTMLElement;
  const close = () => {
    if (el.classList.contains('out')) return;
    el.classList.add('out');
    window.setTimeout(() => el.remove(), 250);
    done();
  };
  el.querySelector('[data-a="rankUpOk"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    close();
  });
  document.body.appendChild(el);
  // Escape and Back close it through the layer stack
  const done = openLayer(el, close, { focus: el.querySelector<HTMLButtonElement>('.rk-up-ok') ?? undefined });
  sfx('champion');
}

/** A saved run from before a game update (features/run-carry): close it with the server and tell the player. */
function settleOldRun() {
  void RunCarry.settle(
    playerName(),
    () => {
      // fresh numbers: the stardust and the ticket it gave back, the Seal offer, Moon Points
      vaultAsked = false;
      RU.dropRankCache();
      rankAsked = 0;
      farmAsked = true;
      farmFetchedAt = Date.now();
      void FU.reloadFarm(() => {
        if (view === 'town') render();
      });
      if (view === 'town') render();
    },
    (moon) => {
      if (moon?.up) showRankUp(moon);
    },
  );
}

/** Reward for a finished run from the server (asked once per run), plus the local history entry. */
function claimReward(r: R.RunState) {
  if (claimAsked.has(r.id) || M.claimed(r.id)) return;
  claimAsked.add(r.id);
  pendingClaim.add(r.id);
  const best = M.bestNote(r.id);
  const summary: M.RunSummary = {
    runId: r.id, hero: r.hero, wins: r.wins, losses: r.losses, days: r.log.length, conceded: !!r.conceded, at: Date.now(),
    bestFightId: best?.fightId, bestText: best?.text, bestTextEn: best?.textEn, mode: r.mode ?? 'casual', ...(r.rules ? { rules: r.rules } : {}),
  };
  // chain mode: the program pays the run (finish_run, chainFinishUi), never the server. The end screen shows what it
  // pays: the same formula (engine::farm::run_stardust / run_stardust_casual = runStardust × stardustMult)
  if (chainOn()) {
    const nth = Math.max(1, FU.farm?.casualRuns ?? 1);
    const stardust = Math.round(runStardust(rulesOf(r).id, r.wins, r.losses).stardust * stardustMult(r.mode ?? 'casual', nth));
    // the total is the wallet's balance (like the server's), not the runs this browser remembers. A run finished on
    // the connect has no balance from before: the town read after it has the reward in it already
    const total = chainDustBefore?.run === r.id ? chainDustBefore.dust + stardust : FU.farm?.stardust;
    M.rememberClaim(r.id, { stardust, ...(total === undefined ? {} : { total }) });
    M.saveLocalRun({ ...summary, stardust });
    pendingClaim.delete(r.id);
    return;
  }
  M.saveLocalRun(summary);
  // given up before its first fight: the server has no record of the run (it would answer 404), and there is
  // nothing to pay, so it is not claimed
  if (!r.log.length) {
    pendingClaim.delete(r.id);
    M.rememberClaim(r.id, { none: true });
    return;
  }
  void M.finishRun({
    runId: r.id, playerId: M.playerId(), name: playerName(), hero: r.hero, wins: r.wins, losses: r.losses, day: r.day,
    rating: r.rating, conceded: !!r.conceded, won: r.phase === 'won', build: R.toBuild(r),
  }).then((res) => {
    pendingClaim.delete(r.id);
    farmAsked = false; // eggs from this run, stardust for unlocks
    vaultAsked = false; // the Seal offer and the Save of this run (the receipt asks again)
    if (res) {
      // the stardust sound plays when the reveal shows the reward (runEndFx)
      M.rememberClaim(r.id, res);
      M.saveLocalRun({ ...summary, stardust: res.stardust });
      if (res.eventReward) DE.markEventStale(); // the town's event card: today's reward is in, a badge maybe new
      if (res.moon) {
        RU.dropRankCache();
        rankAsked = 0;
        // a new step or tier: the ceremony, once the run's reveal has had its moment
        if (res.moon.up) window.setTimeout(() => showRankUp(res.moon!), 2600);
      }
    }
    if (view === 'over') render();
  });
}

/**
 * Remember the memorable bits of a fight of this run (end-of-run page, local history).
 * The line is stored in Thai and English, so switching language later still shows it right.
 */
function noteFight(r: R.RunState, f: FightResponse, build: Build, day: number) {
  const line = () => {
    const nm = namesFn();
    const x = explain(f.result, [build, f.opponent.build], 0, nm, { drawIsLoss: true });
    const m = x.moments.find((y) => y.kind === 'comeback') ?? x.moments.find((y) => y.kind === 'hit');
    const text = L(
      `${f.won ? 'ชนะ' : 'แพ้'} ${nm[1]}${x.close ? ' แบบสูสี' : ''}${m ? ` · ${m.title} ${m.text}` : ''}`,
      `${f.won ? 'Beat' : 'Lost to'} ${nm[1]}${x.close ? ' in a close fight' : ''}${m ? ` · ${m.title} ${m.text}` : ''}`,
    );
    return { x, text };
  };
  const th = withLang('th', line);
  const en = withLang('en', line);
  const x = th.x;
  const comeback = x.moments.some((y) => y.kind === 'comeback' && y.side === 0);
  lastClose = x.close;
  const score = (f.won ? 50 : 0) + (x.close ? 30 : 0) + (comeback ? 40 : 0) + day;
  // the end-of-run screen: your biggest hit (records) and, for a loss, the main reason + what to try
  const refl = reflectEvents(f.result.events);
  let hit = 0;
  for (const e of f.result.events)
    if (e.type === 'damage' && e.side === 1 && e.src !== 'burn' && e.src !== 'fatigue' && !refl.has(e)) hit = Math.max(hit, e.amount + e.blocked);
  const split = (s?: string) => {
    const k = s ? s.indexOf(' → ') : -1;
    return k < 0 ? [s, undefined] : [s!.slice(0, k), s!.slice(k + 3)];
  };
  const [why, tip] = f.won ? [] : split(th.x.reasons[0]);
  const [whyEn, tipEn] = f.won ? [] : split(en.x.reasons[0]);
  M.addFightNote(r.id, {
    day, won: f.won, opp: f.opponent.name, fightId: f.fightId, close: x.close, score, text: th.text, textEn: en.text, hit,
    ...(why ? { why, whyEn, tip, tipEn } : {}),
  });
}

/** Phones upright hide the site header on the shop and the result (as the town and the fight do); this gear shows it
 * (language, sound, help, settings) and any other tap folds it again (the townSettings listener on #panel). */
/**
 * The top-left corner of the run screens that hide the site header (the shop, a fight's result): back to the town,
 * the game's home. The header's logo does the same where the header shows (layout.css shows this button only where
 * it is hidden). Owner report 2026-12-11: a tap on the top-left corner did nothing there. `leave` = the result's
 * "Leave for now" (the run waits, its day clock is saved).
 */
const homeCornerHTML = (a: 'town' | 'leave' = 'town') =>
  `<button class="home-corner" data-a="${a}" aria-label="${esc(L('กลับเมือง', 'Back to town'))}" title="${esc(L('กลับเมือง · รอบนี้รออยู่ เล่นต่อได้ทุกเมื่อ', 'Back to the town · the run waits, go on any time'))}">${icon('home', 22)}<span class="hc-l">${L('เมือง', 'Town')}</span></button>`;

const hdrGearHTML = () =>
  `<button class="small ghost hdr-gear" data-a="townSettings" aria-label="${esc(L('ตั้งค่า ภาษา เสียง และคู่มือ', 'Settings, language, sound and help'))}" aria-expanded="${document.body.classList.contains('hdr-open')}">${icon('gear', 22)}</button>`;

function renderResult() {
  const f = last!;
  const r = run!;
  const link = f.fightId ? `${location.origin}${location.pathname}?replay=${f.fightId}` : '';
  const oname = names[1];
  const x = lastBuild ? explain(f.result, [lastBuild, f.opponent.build], 0, [youName(), oname], { drawIsLoss: true }) : null;
  const draw = f.result.winner === -1;
  tipIds = !f.won && x ? x.suggest : [];
  // the run goes on to tomorrow's shop: the big button says which day
  const goesOn = r.phase !== 'won' && r.phase !== 'dead';
  const nextDay = goesOn && r.day > lastDay ? r.day : undefined;
  const card = lastBuild
    ? resultCardHTML(f.result, [lastBuild, f.opponent.build], [youName(), oname], {
      won: f.won, suggest: x?.suggest ?? [], ...(nextDay ? { nextDay } : {}),
      // losses the run survives at the next day's cost (the one that takes the last heart does not count)
      hearts: { before: lastHearts, after: Math.max(0, r.hp), lossesLeft: Math.floor(Math.max(0, r.hp - 1) / Math.max(1, R.damageFor(r.day))) },
    })
    : '';
  return `<div class="resv">
  ${goesOn ? (document.querySelector('.gd-root') ? '' : homeCornerHTML('leave')) : homeCornerHTML('town')}${hdrGearHTML()}${feedbackBtnHTML('small ghost')}
  <div class="rv-side">
  ${stageSlot(false, 'rv-slot')}
  <div class="mm-result ${f.won ? 'won' : 'lost'}">
    <h2 class="${f.won ? 'win' : 'lose'}">${f.won ? L('ชนะ', 'Victory') : draw ? L('เสมอ (นับเป็นแพ้)', 'Draw (counts as a loss)') : L('แพ้', 'Defeat')} · ${L('วันที่', 'day')} ${lastDay}${x?.close ? ` <span class="mm-tag close">${L('สูสี!', 'Close!')}</span>` : ''}</h2>
    <p>${L('คู่ต่อสู้', 'Opponent')}: <b class="who s1">${esc(oname)}</b> · ${HEROES_BY_ID[f.opponent.build.hero].name}
</p>
    ${f.offline ? `<p class="rv-offline" role="status">📡 ${L('ไฟต์นี้สู้กับ AI ในเครื่อง เพราะติดต่อเซิร์ฟเวอร์ไม่ได้ (รอบนี้เล่นต่อได้ แต่จะไม่ได้รางวัล)', 'This fight was against a local AI, because the server could not be reached (you can play on, but this run will earn no rewards)')}</p>` : ''}
    <p class="info-det">${f.won ? L(`ชนะแล้ว ${r.wins}/${R.winTargetOf(r)}`, `Wins: ${r.wins}/${R.winTargetOf(r)}`) : L(`เสียเลือด ${lastDamage} · เหลือ ${Math.max(0, r.hp)}`, `Lost ${lastDamage} HP · ${Math.max(0, r.hp)} left`)} · ${L('คะแนน build ใหม่', 'new build rating')} ${f.rating}</p>
    ${card}
    ${f.won || card ? '' : `<p class="rv-hearts info-simp" aria-label="${L(`หัวใจของรอบ เหลือ ${Math.max(0, r.hp)} จาก ${R.startHpOf(r)}`, `Run hearts: ${Math.max(0, r.hp)} of ${R.startHpOf(r)} left`)}"><span class="rvh-h">❤</span> <s>${Math.max(0, r.hp) + lastDamage}</s> → <b>${Math.max(0, r.hp)}</b><small>${L(`หัวใจของทั้งรอบ (คนละอันกับเลือดในไฟต์) · หมดเมื่อไรจบรอบ`, `hearts for the whole run (not the fight's HP bar) · the run ends at 0`)}</small></p>`}
  ${f.won ? winRewardHTML(r) : ''}
  ${revealHTML()}
  </div>
  <div class="actions rv-actions"><button class="primary rv-next" data-a="next" data-key="Enter Space">${nextDay && r.phase === 'shop' ? L(`ไปวันที่ ${nextDay} »`, `On to day ${nextDay} »`) : L('ต่อไป ▶', 'Continue ▶')}</button>${
    goesOn && !document.querySelector('.gd-root') ? `<button class="rv-leave" data-a="leave" title="${esc(L('กลับเมือง · รอบนี้รออยู่ เล่นต่อได้ทุกเมื่อ', 'Back to the town · the run waits, go on any time'))}">🏠 ${L('พักไว้ก่อน', 'Leave for now')}</button>` : ''
  }${x && !x.close ? `<button data-a="rewatch">${L('▶ ดูไฟต์นี้อีกครั้ง', '▶ Watch this fight again')}</button>` : ''}</div>
  </div>
  <div class="rv-main glass">
  <div class="rv-more">${x ? P.fightHighlights(x, { replayAction: 'rewatch' }) : ''}</div>
  <h3>${L('สรุปการสู้', 'Fight summary')}</h3>
  ${x ? explainHTML(f.result, x, 0) : ''}
  <button class="ghost rv-more-btn info-simp" data-a="more">${L('ดูสถิติทั้งหมด ▾', 'All the numbers ▾')}</button>
  <div class="rv-more">
  ${lastBuild ? vsSummary(f.result, [lastBuild, f.opponent.build], [youName(), oname]) : ''}
  <h3>${L(`build ของ ${esc(oname)}`, `Build of ${esc(oname)}`)}</h3>
  ${buildList(f.opponent.build)}
  ${link ? `<p class="muted">${L('ลิงก์ replay:', 'Replay link:')} <input class="link" readonly value="${esc(link)}" onclick="this.select()"></p>` : ''}
  </div>
  </div>
  </div>`;
}

/** The prize strip on a won fight: this win's star landing in the 10-star row, tomorrow's coins, the streak,
 * and how far the crown is. Animated once (CSS), with confetti from the card. */
function winRewardHTML(r: R.RunState) {
  const inc = R.incomeFor(r.day, r.streak, r.hero, rulesOf(r));
  const left = Math.max(0, R.winTargetOf(r) - r.wins);
  const stars = Array.from({ length: R.winTargetOf(r) }, (_, i) =>
    `<i class="wr-star${i < r.wins ? ' on' : ''}${i === r.wins - 1 ? ' new' : ''}" style="--i:${i}"></i>`).join('');
  const bits = Array.from({ length: 18 }, (_, i) => `<b class="wr-bit" style="--i:${i}"></b>`).join('');
  return `<div class="win-reward" role="status">
    <div class="wr-burst" aria-hidden="true">${bits}</div>
    <div class="wr-title">🏆 ${L(`ชนะครั้งที่ ${r.wins}!`, `Win #${r.wins}!`)}</div>
    <div class="wr-stars" aria-label="${r.wins}/${R.winTargetOf(r)}">${stars}</div>
    <div class="wr-row">
      <span class="wr-chip wr-gold">🪙 ${L('พรุ่งนี้ได้', 'Tomorrow')} <b>+${inc.base + inc.bonus}</b>${inc.bonus ? ` <small>(${L('โบนัสชนะติด', 'streak bonus')} +${inc.bonus})</small>` : ''}</span>
      ${r.streak >= 2 ? `<span class="wr-chip wr-streak">🔥 ${L(`ชนะติด ${r.streak}`, `${r.streak} in a row`)}</span>` : ''}
      ${rulesOf(r).id === 'sprint'
        ? `<span class="wr-chip wr-sprint">⚡ ${left ? L(`อีก ${left} ชนะ จบสปรินต์`, `${left} more to clear the Sprint`) : L('จบสปรินต์!', 'Sprint cleared!')}</span>`
        : `<span class="wr-chip wr-crown">👑 ${left ? L(`อีก ${left} ชนะ ได้มงกุฎ`, `${left} more for the crown`) : L('ได้มงกุฎ!', 'Crown!')}</span>`}
    </div>
  </div>`;
}

/** Awaken: how many skills it would level up. */
function awakenCount() {
  const n = R.awakenPreview(run!).filter(Boolean).length;
  return n ? L(`อัป ${n} ใบ`, `${n} skill${n > 1 ? 's' : ''} up`) : L('ไม่มี Lv1 ให้อัป', 'no Lv1 skill to level');
}

/** Last chance: your skills under the three powers, showing what each power would do to them. Pointing at (or focusing)
 * a power highlights its part (data-show on .lc-build, set in onLcHover). */
function lcBuild() {
  const r = run!;
  const up = R.awakenPreview(r);
  const rows = r.skills
    .map((k, i) => {
      const t = bonusTotals(r.skills, i);
      const v = up[i];
      const next = v ? { ...k, v } : null;
      const aw = next
        ? `<span class="lc-fx lc-awaken">▲ ${L('ตื่นพลัง', 'Awaken')} → <b>${nodeOf(next).name} Lv2</b> ${chipsHTML(next)}</span>`
        : `<span class="lc-fx lc-awaken lc-same">${L('ตื่นพลัง: เลเวลสูงแล้ว ไม่เปลี่ยน', 'Awaken: already Lv2+, no change')}</span>`;
      const mk = `<span class="lc-fx lc-mark">✦ ${k.mark ? L(`มีตรา ${R.MARK_INFO[k.mark].name} แล้ว (ใส่ใหม่จะแทน)`, `has ${R.MARK_INFO[k.mark].name} (a new mark replaces it)`) : L('ใส่ตราวิญญาณได้', 'can take the Spirit Mark')}</span>`;
      return `<li class="line-${SKILLS[k.id].line}${v ? ' will-up' : ''}"><img class="skill-icon" src="${skillIcon(k.id)}" alt=""><div class="sk-text">${skillLine(k, t.on, t.haste)}${aw}${mk}</div></li>`;
    })
    .join('');
  const supply = `<li class="lc-fx lc-supply lc-slot">＋ ${L('ช่อง skill ใหม่ (ถาวร) และเงิน +8 ไว้ซื้อของวันพรุ่งนี้', 'A new skill slot (for good) and +8 gold for tomorrow')}</li>`;
  return `<div class="lc-build" data-show="awaken">
    <h3>${L('skill ของคุณ', 'Your skills')} <small class="muted">${L('ชี้ที่พลังด้านบนเพื่อดูว่าจะเปลี่ยนอะไร', 'point at a power above to see what it changes')}</small></h3>
    <ol class="build readonly lc-list">${rows}${supply}</ol>
  </div>`;
}

/** Hover / focus on a last-chance power: show its effect on the skill list. */
function onLcHover(ev: Event) {
  if (view !== 'lastchance') return;
  const b = (ev.target as Element).closest?.<HTMLElement>('[data-a="lc"]');
  const box = $panel.querySelector<HTMLElement>('.lc-build');
  if (b && box && box.dataset.show !== b.dataset.i) box.dataset.show = b.dataset.i!;
}

function renderLastChance() {
  scene.idle(run!.hero, R.lookOf(run!));
  const r = run!;
  // when each power is good, with this build's numbers; the best fit gets a badge
  const lv1 = r.skills.filter((k) => k.v === '').length;
  const lv3 = r.skills.filter((k) => lvOf(k.v) >= R.MAX_LV).length;
  const full = R.slotsOf(r) >= R.MAX_SLOTS;
  const best = lv1 >= 2 ? 'awaken' : lv3 >= 2 && !r.skills.some((k) => k.mark || k.markHidden) ? 'mark' : 'supply';
  const when = {
    awaken: L(`ดีเมื่อมี skill Lv1 หลายตัว · คุณมี <b>${lv1}</b>`, `Best with many Lv1 skills · you have <b>${lv1}</b>`),
    mark: L(`ดีเมื่อ skill หลักเป็น Lv3 แล้ว · คุณมี Lv3 <b>${lv3}</b> ตัว`, `Best once your main skills are Lv3 · you have <b>${lv3}</b> at Lv3`),
    supply: full ? L(`ดีเมื่อมีของอยากซื้อ · ได้เงิน <b>${R.SUPPLY_GOLD_FULL}</b>`, `Best when you have things to buy · <b>${R.SUPPLY_GOLD_FULL}</b> gold`) : L(`ดีเมื่อมีของอยากซื้อและอยากได้ช่องเพิ่ม · ช่องตอนนี้ <b>${R.slotsOf(r)}/${R.MAX_SLOTS}</b>`, `Best when you want to buy more and need a slot · slots now <b>${R.slotsOf(r)}/${R.MAX_SLOTS}</b>`),
  };
  const tag = (k: 'awaken' | 'mark' | 'supply') => (k === best ? `<span class="lc-badge">${L('เหมาะกับคุณ', 'Fits you')}</span>` : '');
  return `<div class="lay">
  <div class="lay-side">${stageSlot(true)}</div>
  <section class="lay-main glass">
  <h2 class="lose">${L('เลือดหมด… แต่ยังไม่จบ', 'Out of HP… but not out yet')}</h2>
  <p>${L(
    'คุณเข้าสู่สถานะ <b>กึ่งวิญญาณ</b>: กลับมาด้วยเลือด 1 แพ้อีกครั้งคือจบรอบ เลือกพลังหนึ่งอย่าง',
    'You become a <b>half-spirit</b>: you come back with 1 HP, and one more loss ends the run. Pick one power',
  )}</p>
  <div class="heroes">
    <button class="hero${best === 'awaken' ? ' lc-best' : ''}" data-a="lc" data-i="awaken" data-key="1">${tag('awaken')}<b>${L('ตื่นพลัง', 'Awaken')}</b><span class="lc-count">${awakenCount()}</span><span>${L('skill Lv1 ทุกใบขึ้นเป็น Lv2 (สุ่มทาง A หรือ B)', 'Every Lv1 skill becomes Lv2 (random branch A or B)')}</span><span class="lc-when">${when.awaken}</span></button>
    <button class="hero${best === 'mark' ? ' lc-best' : ''}" data-a="lc" data-i="mark" data-key="2">${tag('mark')}<b>${L('ตราวิญญาณ', 'Spirit Mark')}</b><span>${L('สุ่มตราหนึ่งในสี่แบบ แล้วเลือกใส่ skill', 'Get 1 of 4 random marks, then pick a skill for it')}</span><span class="lc-when">${when.mark}</span></button>
    <button class="hero${best === 'supply' ? ' lc-best' : ''}" data-a="lc" data-i="supply" data-key="3">${tag('supply')}<b>${L('เสบียงสุดท้าย', 'Last Supplies')}</b><span>${R.slotsOf(run!) >= R.MAX_SLOTS ? L(`ช่อง skill เต็ม ${R.MAX_SLOTS} แล้ว: ได้เงิน ${R.SUPPLY_GOLD_FULL} แทน`, `Slots are full (${R.MAX_SLOTS}): ${R.SUPPLY_GOLD_FULL} gold instead`) : L('เงิน 8 และช่อง skill +1 ถาวร', '8 gold and +1 skill slot for good')}</span><span class="lc-when">${when.supply}</span></button>
  </div>
  ${lcBuild()}
  </section>
  </div>`;
}

function renderMark() {
  const r = run!;
  // a ranked run's last-chance mark is hidden: the server reveals its kind in the next fight (sim v20)
  const m = r.pendingHidden
    ? { name: L('ตราลึกลับ', 'Hidden mark'), desc: L('ทำงานทันที ชนิดจะเปิดหลังสู้ครั้งถัดไป', 'it works right away; its kind is revealed after your next fight') }
    : R.MARK_INFO[r.pendingMark!];
  scene.idle(r.hero, R.lookOf(r));
  return `<div class="lay">
  <div class="lay-side">${stageSlot(true)}</div>
  <section class="lay-main glass">
  <h2>${L('ได้ตรา', 'New mark')}: ${m.name}</h2>
  <p>${m.desc} · ${L('เลือก skill ที่จะใส่ตรา', 'pick the skill that gets the mark')} ${D.markCountHTML(r.skills, r.wishMarks ?? 0)}</p>
  <ol class="build lc-list mark-list">${r.skills
    .map((k, i) => {
      const t = bonusTotals(r.skills, i);
      const repl = k.mark && k.mark !== r.pendingMark ? `<span class="lc-fx lc-warn">${L('แทนตราเดิม', 'replaces')} ${R.MARK_INFO[k.mark].name}</span>` : '';
      return `<li class="line-${SKILLS[k.id].line}"><img class="skill-icon" src="${skillIcon(k.id)}" alt=""><div class="sk-text">${skillLine(k, t.on, t.haste)}
        <span class="lc-fx lc-mark">✦ ${m.name}: ${m.desc}</span>${repl}</div>
        <span class="btns"><button class="primary" data-a="mark" data-i="${i}"${i < 9 ? ` data-key="${i + 1}"` : ''}>${L('ใส่ตรานี้', 'Mark this')}</button></span></li>`;
    })
    .join('')}</ol>
  <div class="actions"><button class="ghost" data-a="mark" data-i="-1" data-key="x">${L('ไม่ใส่', 'Skip')}</button></div>
  </section>
  </div>`;
}

function renderOver() {
  const r = run!;
  scene.idle(r.hero, R.lookOf(r));
  const won = r.phase === 'won';
  const notes = M.fightNotes(r.id);
  const stats: RC.RunStats = {
    runId: r.id, hero: r.hero, wins: r.wins, losses: r.losses, won,
    streak: RC.bestStreakOf(r.log), hit: Math.max(0, ...notes.map((n) => n.hit ?? 0)), sprint: rulesOf(r).id === 'sprint',
  };
  const recap = RC.recapFor(stats); // before claimReward: the local history must not count this run yet
  claimReward(r);
  const c = M.claimed(r.id);
  const reward = pendingClaim.has(r.id) ? undefined : c && 'stardust' in c ? c : null;
  // v5.1 receipt (Seal offer, line rank, Save): needs the store once the reward is in
  if (reward) askVault(['over']);
  const plan = RC.revealPlan(won, r.wins);
  const clock = RF.clock(r.id, plan, r.wins);
  const rewardAt = RF.rewardAt(r.id, reward !== undefined, !!reward && reward.stardust > 0);
  const total = reward?.total ?? (reward === undefined ? null : M.localHistory().reduce((n, x) => n + (x.stardust ?? 0), 0) || null);
  const lastLog = r.log.at(-1);
  const lastNote = lastLog ? notes.find((n) => n.day === lastLog.day) : undefined;
  const en = getLang() === 'en';
  const ended = !won && !r.conceded && lastLog && !lastLog.won
    ? { day: lastLog.day, close: !!lastNote?.close, why: (en ? lastNote?.whyEn : undefined) ?? lastNote?.why, tip: (en ? lastNote?.tipEn : undefined) ?? lastNote?.tip }
    : null;
  // "Play again": the same hero and mode in one tap when that is possible now, else what the button does instead
  const next = replayNow()!;
  // the one nearest goal, from numbers the browser has (features/run-end/replay.ts); none in reach = no card
  const line = HEROES_BY_ID[r.hero].line;
  const v = VU.vault;
  const goal = RP.nearestGoal({
    heroName: HEROES_BY_ID[r.hero].name, won, wins: r.wins, losses: r.losses, winTarget: R.winTargetOf(r), sprint: stats.sprint,
    crowned: recap.cur.crowned.includes(r.hero), flawless: recap.cur.flawless > 0, bestWins: recap.cur.bestWins,
    moonPts: reward?.moon ? reward.moon.after : null,
    seals: v ? v.seals.length + v.tray.length + v.mail.length : null, sealWins: SEAL_D_WINS,
    line: v ? { name: LINE_NAME[line], rank: v.lineRank[line] ?? 0, need: LINE_RANK_C } : null,
    team: TU.towerTeamSize(),
    towerBest: TU.tower && TU.towerRevealed() ? Math.max(0, ...TU.tower.firstClears) : null,
  });
  if (overFor !== r.id) {
    overFor = r.id;
    overDetails = false;
  }
  // counted once per run, when the reward (and with it the goal's numbers) is in
  overGoal = reward !== undefined ? goal?.kind ?? null : null;
  return stageSlot(true, 'over-slot bleed') + P.runOverPage({
    won, conceded: !!r.conceded, hero: r.hero, heroArt: heroArt(r.hero, '', myLook(r.hero, R.lookOf(r))), wins: r.wins, losses: r.losses,
    winTarget: R.winTargetOf(r), sprint: stats.sprint, days: r.log.length, rating: r.rating, streak: stats.streak, buildHTML: buildCardBlock(r),
    historyHTML: P.historyList(r.log, notes), best: M.bestNote(r.id), reward, total, recap,
    fresh: RC.freshRecords(stats, recap, reward?.bestWins), goal, ended, again: { label: next.label, note: next.note, start: next.go === 'start' }, details: overDetails,
    receiptHTML: VU.receiptHTML(r.hero, r.id, reward) + RU.moonReceiptHTML(reward?.moon) + DC.defenseLineHTML(r.log),
    plan, el: clock.el, on: clock.on, rewardAt,
  });
}

/** The Build Card on the run-end screen (every finished run), with its "save image" button and the full list below. */
function buildCardBlock(r: R.RunState) {
  const card = D.buildCardHTML({
    hero: r.hero, heroArt: heroArt(r.hero, '', myLook(r.hero, R.lookOf(r))), player: displayName(myShownName() ?? 'ผู้เล่น'), won: r.phase === 'won',
    wins: r.wins, losses: r.losses, winTarget: R.winTargetOf(r), skills: r.skills, relics: r.relics ?? [], log: r.log, rating: r.rating,
  });
  return `<div class="bc-wrap">${card}<div class="actions"><button data-a="saveBuild">${L('บันทึกการ์ด build เป็นรูป', 'Save the build card as an image')}</button></div>
    <details class="bc-list"><summary>${L('ดูรายละเอียดทุก skill', 'Every skill in detail')}</summary>${buildList(R.toBuild(r))}</details></div>`;
}
/** the Build Card as data for the PNG (shareCard.ts) */
function buildCardImage(r: R.RunState): BuildCardImage {
  const h = HEROES_BY_ID[r.hero];
  const lv = ultLevel(R.toBuild(r));
  const glyph: Record<string, string> = { burn: '✹', echo: '↻', quick: '»', steadfast: '⛨' };
  return {
    runId: r.id, heroSvg: renderChibi(rollLook(r.hero, myLook(r.hero, R.lookOf(r)))), heroName: h.name,
    heroLine: `${LINE_NAME[h.line]} · ★ ${h.ult.name} ${lv ? `Lv${lv}` : L('ล็อก', 'locked')}`,
    player: displayName(myShownName() ?? 'ผู้เล่น'), won: r.phase === 'won', wins: r.wins, losses: r.losses,
    skills: r.skills.map((k) => {
      const rar = rarityOf(k.id, k.v);
      const style = k.v ? SKILLS[k.id].tree[k.v[0] as 'a'].style ?? '' : '';
      return {
        id: k.id, name: nodeOf(k).name, rarity: rar, star: k.star ?? 0,
        meta: `Lv${lvOf(k.v)}${style ? ` · ${style}` : ''}${rar !== 'common' ? ` · ${D.rarityName(rar)}` : ''}`,
        mark: k.mark ? `${glyph[k.mark]} ${R.MARK_INFO[k.mark].name}` : k.markHidden ? `? ${L('ตราลึกลับ', 'hidden mark')}` : '',
      };
    }),
    relics: (r.relics ?? []).map((id) => `${RELICS_BY_ID[id]?.icon ?? ''} ${D.relicName(id)}`),
    log: r.log.map((x) => (x.won ? 'w' : x.draw ? 'd' : 'l')),
    title: L('Mochi Moon · การ์ด build', 'Mochi Moon · Build card'),
    summary: L(`★ ${r.skills.reduce((n, k) => n + (k.star ?? 0), 0)} · ◆ ${r.skills.filter((k) => rarityOf(k.id, k.v) === 'epic').length} · ตรา ${r.skills.filter((k) => k.mark || k.markHidden).length}`, `★ ${r.skills.reduce((n, k) => n + (k.star ?? 0), 0)} · ◆ ${r.skills.filter((k) => rarityOf(k.id, k.v) === 'epic').length} · marks ${r.skills.filter((k) => k.mark || k.markHidden).length}`),
    footer: `${location.host} · ${new Date().toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'th-TH')}`,
  };
}

/** Share card of the crowned run on screen. */
function cardData(r: R.RunState): CardData {
  const flawless = r.losses === 0;
  return {
    runId: r.id, heroSvg: renderChibi(rollLook(r.hero, myLook(r.hero, R.lookOf(r)))), heroName: HEROES_BY_ID[r.hero].name,
    player: displayName(myShownName() ?? 'ผู้เล่น'), wins: r.wins, losses: r.losses, winTarget: R.winTargetOf(r),
    streak: RC.bestStreakOf(r.log), skills: r.skills.map((k) => k.id), stars: r.skills.map((k) => k.star ?? 0), ...(rulesOf(r).id === 'sprint' ? { sprint: true } : {}),
    relics: (r.relics ?? []).map((id) => `${RELICS_BY_ID[id]?.icon ?? ''} ${L(RELICS_BY_ID[id]?.name[0] ?? id, RELICS_BY_ID[id]?.name[1] ?? id)}`),
    title: r.rules === 'sprint' ? (flawless ? L('สปรินต์ไร้พ่าย!', 'Flawless Sprint!') : L('จบสปรินต์ดวงจันทร์!', 'Moon Sprint cleared!')) : flawless ? L('มงกุฎไร้พ่าย!', 'Flawless crown!') : L('มงกุฎดวงจันทร์!', 'Moon crown!'),
    sub: L(`ชนะครบ ${R.winTargetOf(r)} ในสนามดวงจันทร์`, `All ${R.winTargetOf(r)} wins in the moon arena`),
    recordLine: L(`ชนะ ${r.wins} · แพ้ ${r.losses} · ชนะติด ${RC.bestStreakOf(r.log)}`, `${RC.nWins(r.wins)} · ${r.losses} ${r.losses === 1 ? 'loss' : 'losses'} · best streak ${RC.bestStreakOf(r.log)}`),
    footer: `${location.host} · ${new Date().toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'th-TH')}`,
  };
}

let overFocused = '';
/** the run on the end screen, whether its Details are open, and its goal's kind (for the next_goal_shown event) */
let overFor = '';
let overDetails = false;
let overGoal: RP.GoalKind | null = null;
const GOAL_SEEN_KEY = 'mochi.goal.seen';
/** After the end screen renders: count-ups, the share card, focus on "Play again" once the reveal is over. */
function overAfterRender() {
  const r = run;
  if (!r) return;
  askAfterRun({ runId: r.id, hero: r.hero, wins: r.wins, day: r.day, heroName: HEROES_BY_ID[r.hero]?.name }, () => RF.revealing());
  if (overGoal && fetchStore(GOAL_SEEN_KEY) !== r.id) {
    store(GOAL_SEEN_KEY, r.id);
    track('next_goal_shown', { kind: overGoal });
  }
  RF.countUps($panel, () => {
    if (overFocused === r.id) return;
    overFocused = r.id;
    const b = $panel.querySelector<HTMLButtonElement>('.re-again');
    if (b && !document.activeElement?.closest('#panel button, #panel a, input')) b.focus({ preventScroll: true });
  });
  const slot = $panel.querySelector<HTMLElement>('[data-card]');
  if (slot && r.phase === 'won') {
    const d = cardData(r);
    const key = d.runId + d.title;
    void cardBlob(d).then((b) => {
      const el = $panel.querySelector<HTMLElement>('[data-card]');
      if (!el) return;
      if (!b) {
        el.remove();
        return;
      }
      if (!cardURLs.has(key)) cardURLs.set(key, URL.createObjectURL(b));
      const img = document.createElement('img');
      img.src = cardURLs.get(key)!;
      img.alt = d.sprint ? L('การ์ดสปรินต์ของคุณ', 'Your Sprint card') : L('การ์ดมงกุฎของคุณ', 'Your crown card');
      img.width = 1200;
      img.height = 675;
      el.replaceChildren(img);
    });
  }
}
/** object URLs of drawn share cards (per run and language) */
const cardURLs = new Map<string, string>();

/** End screen: skip the reveal, or start the next run (Enter / R). */
function overKey(e: KeyboardEvent) {
  if (view !== 'over' || !run || treeOpen) return;
  if (typingOrModified(e)) return;
  const t = e.target as HTMLElement | null;
  const onControl = !!t?.closest('button, a, summary');
  if (RF.revealing() && (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape')) {
    e.preventDefault();
    RF.skip();
    render();
    return;
  }
  if (e.repeat) return;
  if ((e.key === 'Enter' && !onControl) || keyName(e) === 'r') {
    e.preventDefault();
    replayGo('end');
  }
}

/** Display names of a replay: "คุณ" (you) for your own fights, and never two identical names. */
function replayNames(f: ReplayRecord): [string, string] {
  const mine = !!hexShow || !!duelOut || !!run?.log.some((l) => l.fightId === f.id) || M.localHistory().some((h) => h.bestFightId === f.id);
  const a = mine ? youName() : displayName(f.a.name || 'ผู้เล่น');
  const b = oppLabel({ name: f.b.name, ai: f.b.ai, tier: (f.b as { tier?: unknown }).tier });
  return b === a ? [`${a} ${L('(ซ้าย)', '(left)')}`, `${b} ${L('(ขวา)', '(right)')}`] : [a, b];
}

/** a duel's result screen: what kind of duel it was and how it went */
function duelTitle(d: DuelResult): string {
  const kind = d.rematch ? L('แก้มือ', 'Rematch') : d.counted ? 'Moon Duel' : L('Duel ฝึกซ้อม', 'Practice duel');
  return `🌙 ${kind}: ${d.draw ? L('เสมอ', 'a draw') : d.won ? L('คุณชนะ!', 'you won!') : L('คุณแพ้', 'you lost')}`;
}
/** what the duel paid (the day's counted one: wood for the town and the duel days), or that it pays nothing */
function duelPaidHTML(d: DuelResult): string {
  if (d.rematch) return `<p class="small dl-paid">${L('แก้มือไม่มีรางวัล: สู้เพื่อความสะใจ', 'A rematch pays nothing: it is for the feeling')}</p>`;
  if (!d.counted) return `<p class="small dl-paid">${L(`ฝึกซ้อมไม่มีรางวัล · วันนี้ฝึกได้อีก ${d.practiceLeft} ไฟต์`, `Practice pays nothing · ${d.practiceLeft} more today`)}</p>`;
  const streak = DU.streakHTML(d);
  return `<p class="dl-paid">${d.paid.wood ? `<b>${FU.resIcon('wood')} +${d.paid.wood}</b> ${L('เข้าเมืองของคุณ', 'for your town')}` : ''}${d.paid.wood && streak ? ' · ' : ''}${streak}</p>
  <p class="small muted">${L('Duel นี้อยู่นอกสนามประลอง: ไม่กระทบแรงค์หรือรอบที่เล่นอยู่ · ไฟต์ใหม่พรุ่งนี้', 'A duel is outside the Arena: it changes no rank and no run · a new one tomorrow')}</p>`;
}

/** a side of a Hex fight on the full page. A run's traits work outside the fight, and only the player's own are known */
function hexSubject(k: 0 | 1, r: CombatResult): Subject {
  const { res, run: mine } = hexShow!;
  const t = k ? res.replay.b : res.replay.a;
  const h = HEROES_BY_ID[t.hero];
  const seed = lookSeed({ name: seedNames[k], build: k ? replay!.b.build : replay!.a.build });
  const [icons, own] = [t.board.filter(Boolean).length, k === 0 ? mine.traits.map((x) => hexPage!.traitText(t.hero, x)) : []];
  const box = (i: string, n: string, v: string | number) => `<div class="sx"><i aria-hidden="true">${i}</i><span>${n}</span><b>${v}</b></div>`;
  return {
    name: names[k], c: LINE_COLORS[h.line], hero: t.hero, team: t,
    // the same clothes as in the fight
    art: `<span class="hero-art">${renderChibi(rollLook(t.hero, k ? seed : myLook(t.hero, seed)))}</span>`,
    sub: `<small>${esc(h.name)} · ${esc(LINE_NAME[h.line])}</small>`,
    about: [
      { t: L('ในไฟต์นี้', 'In this fight'), html: `<div class="sts">${box('❤️', L('เลือด', 'HP'), r.maxHp[k])}${box('⬡', L('ช่อง', 'Hexagons'), icons)}${box('★', L('ท่าไม้ตาย', 'Ultimate'), t.ult ? L('พร้อม', 'Ready') : L('ล็อกอยู่', 'Locked'))}</div>` },
      ...(own.length ? [{ t: L('Trait ของรอบนี้', 'Traits of this run'), html: `<div class="trs">${own.map(([a, b]) => `<div class="trx r1"><b>${esc(a)}</b><small>${esc(b)}</small></div>`).join('')}</div>` }] : []),
      { t: '', html: aboutHTML(t.hero, 'bare', ' ') },
    ],
  };
}

/**
 * An Arena battle: only the arena, full screen, with the HP on top, what the battle is about under it and the two
 * boards in the lower corners. `done`: the same picture with how it went over it.
 */
function hexArenaHTML({ res, run: r, terms, coins }: NonNullable<typeof hexShow>, done = false) {
  const h = fightHudHTML(true);
  // the HUD is painted by the fight itself: after it, the page keeps the last picture
  const last = (sel: string, html: string) => (done && $panel.querySelector(`.hexf ${sel}`)?.outerHTML) || html;
  const pop = done && endPopHTML({
    result: res.won ? 'w' : res.draw ? 'd' : 'l', hp: r.hp, lost: res.lost, maxHp: RULES.classic.startHp, wins: r.wins, target: hexWins(r), coins,
    next: hexOver() ? L('ดูผลทั้งเกม', 'See how it ended') : L(`ไปรอบที่ ${r.round}`, `Go to round ${r.round}`),
  });
  return `<div class="fightv fv2 hexf${done ? ` done ${res.won ? 'w' : res.draw ? 'd' : 'l'}` : ''}" id="hexf-${hexPlays}">
  <div class="fv-arena">${stageSlot(false, 'fv-slot')}${last('.fh-qs', h.queues)}${terms}${h.over}${last('.fh-band', h.band)}</div>
  ${pop || `<button class="hexf-skip" data-a="skip" data-key="Space Enter">${L('ข้าม', 'Skip')}</button>`}</div>`;
}

function renderReplayDone() {
  const f = replay!;
  const d = duelOut;
  if (hexShow) return hexArenaHTML(hexShow, true);
  const x = replayResult ? explain(replayResult, [f.a.build, f.b.build], 0, names) : null;
  return `<div class="resv${d ? ' duelv' : ''}">
  <div class="rv-side">
  ${stageSlot(false, 'rv-slot')}
  <div class="mm-result"><h2>${d ? duelTitle(d) : f.tower ? L(`หอเวท F${f.tower.floor}`, `Tower F${f.tower.floor}`) : `${L('Replay วันที่', 'Replay: day')} ${f.day}`}${x?.close ? ` <span class="mm-tag close">${L('สูสี!', 'Close!')}</span>` : ''}</h2>${d ? duelPaidHTML(d) : ''}
  <p><span class="who s0">${esc(names[0])}</span> <span class="muted">vs</span> <span class="who s1">${esc(names[1])}</span></p>${
    f.tower?.end === 'swap'
      ? `<p class="small">${L('ศัตรูเลือดเหลือถึงเกณฑ์ Finisher: ตัวนี้สลับออก ให้ Finisher เข้าต่อ (ไม่ใช่เสมอ)', 'The enemy reached the Finisher share: this hero tagged out and the Finisher went in (not a draw)')}</p>`
      : f.tower?.end === 'time'
        ? `<p class="small">${L('หมดเวลา: ตัวนี้ถอยให้ตัวถัดไปเข้า', 'Time ran out: this hero stepped back for the next one')}</p>`
        : ''
  }</div>
  <div class="actions rv-actions"><button data-a="replayAgain" data-key="r">${L('▶ ดูอีกครั้ง', '▶ Watch again')}</button>${d?.build && d.practiceLeft > 0 && d.builds.some((b) => b.id === d.build) ? `<button data-a="duelGo" data-i="${esc(d.build)}">${L('ฝึกซ้อมอีกไฟต์', 'Practice again')}</button>` : ''}<button class="primary" data-a="leaveReplay" data-key="Enter">${d ? L('กลับเมือง', 'Back to town') : f.tower ? L('กลับหอเวท', 'Back to the Tower') : f.id === CHAIN_LAST ? L('กลับไปที่รอบ', 'Back to your run') : L('เล่นเกมของคุณ', 'Play your own game')}</button></div>
  </div>
  <div class="rv-main glass">
  ${x ? P.fightHighlights(x) : ''}
  <h3>${L('สรุปการสู้', 'Fight summary')}</h3>
  ${replayResult && x ? explainHTML(replayResult, x, 0) : ''}
  ${replayResult ? vsSummary(replayResult, [f.a.build, f.b.build], names) : ''}
  <div class="two">
    <div><h3><span class="who s0">${esc(names[0])}</span> · ${HEROES_BY_ID[f.a.build.hero].name}</h3>${buildList(f.a.build)}</div>
    <div><h3><span class="who s1">${esc(names[1])}</span> · ${HEROES_BY_ID[f.b.build.hero].name}</h3>${buildList(f.b.build)}</div>
  </div>
  </div>
  </div>`;
}

function renderProfile() {
  if (!profileData && !profileLoading) {
    profileLoading = true;
    // chain mode: the server knows nothing of this wallet: this browser's runs, plus the chain's card (chainProfileCard)
    void (chainOn() ? Promise.resolve(null) : M.getProfile(M.playerId())).then((p) => {
      profileLoading = false;
      // the server may not have profiles yet: fall back to this browser's finished runs
      profileData = p && (p.runs || p.last.length) ? p : M.localProfile();
      if (p && !p.runs && !p.last.length) profileData.name = p.name;
      if (view === 'profile') render();
    });
  }
  return P.profilePage(profileData, myShownName() ?? 'ผู้เล่น', profileLoading, myHeroArt, chainProfileCard(), chainOn() ? (myShownName() ? 'fixed' : 'choose') : 'rename');
}
/** chain mode: the profile page's card of what the chain holds (best score, runs, wallet); read once per visit */
let chainProf: Chain.ChainProfile | null = null;
let chainProfAsked = 0;
function chainProfileCard(): string {
  if (!chainOn()) return '';
  if (Date.now() - chainProfAsked > 15_000) {
    chainProfAsked = Date.now();
    void C.chainProfile().then((p) => { chainProf = p; if (view === 'profile') render(); }, () => {});
  }
  const p = chainProf;
  const best = p ? bestRunText(p.bestScore) : '…';
  return `<section class="mm-card chain-prof"><h2>⛓ ${L('บนเชน', 'On chain')}</h2>
    <p class="muted small">${L('ส่วนนี้อ่านจากเชนโดยตรง สถิติด้านล่างคือรอบที่เล่นในเบราว์เซอร์นี้', 'This card is read from the chain itself; the stats below are the runs played in this browser')}</p>
    <div class="cp-row"><span>${L('ดีที่สุดในซีซัน', 'Season best')}</span><b>${best}</b></div>
    <div class="cp-row"><span>${L('รอบที่เริ่ม', 'Runs started')}</span><b>${p ? p.runsStarted : '…'}</b></div>
    <button class="small" data-a="chainProfile">${L('เปิดโปรไฟล์บนเชน', 'Open the on-chain profile')}</button></section>`;
}

function renderLeaderboard() {
  if (!lbData && !lbLoading) {
    lbLoading = true;
    const period = lbPeriod;
    // chain mode: the live public board from chain data (Arena tabs); the Tower tab is unchanged
    const read = chainOn() && period !== 'tower' ? CB.chainLeaderboard().catch(() => ({ entries: [], chain: { note: L('อ่านกระดานจากเชนไม่ได้ตอนนี้ ลองเปิดใหม่อีกครั้ง', 'Could not read the board from the chain right now: open it again') } })) : M.getLeaderboard(period);
    void read.then((lb) => {
      if (period !== lbPeriod) return;
      lbLoading = false;
      lbData = lb ?? { entries: [] };
      if (view === 'leaderboard') render();
    });
  }
  const shown = lbBuildRank !== null ? lbData?.entries.find((e) => e.rank === lbBuildRank) : undefined;
  return P.leaderboardPage(lbPeriod, lbData && (lbData.entries.length || lbData.chain) ? lbData : null, lbLoading, M.localHistory(), heroArt) + (shown ? P.lbBuildModal(shown, heroArt) : '');
}

/** Today's-arena scouting chip, placed above the fight button of the shop (the shop itself is not touched). */
function mountScout() {
  const r = run;
  const btn = $panel.querySelector('[data-a="fight"]');
  const row = btn?.closest('.actions');
  let slot = $panel.querySelector<HTMLElement>('.sv-scout');
  if (!r || (!row && !slot)) return;
  if (!slot) {
    slot = document.createElement('div');
    slot.className = 'mm-scout-slot';
    row!.before(slot);
  }
  const box = slot;
  const day = r.day;
  // chain mode: finished runs in the public pool only (never the server's builds)
  void (chainOn() ? CB.chainScout(day).catch(() => null) : M.scout(day, r.rating, r.id, r.rules)).then((s) => {
    if (view === 'shop' && run?.day === day && box.isConnected) box.innerHTML = P.scoutChip(s, day);
  });
}

// ---------- combat log ----------
/** builds of the fight on screen [left, right] (for skill variant names in the log) */
let logBuilds: [Build, Build] | null = null;
/** start a new combat log: remember the builds and which damage events are thorns reflections */
function beginLog(result: CombatResult, builds: [Build, Build]) {
  logBuilds = builds;
  logRefl = reflectEvents(result.events);
  logHist = [];
  dots = [{ burn: 0, poison: 0 }, { burn: 0, poison: 0 }];
  paintDots();
}
/** burn / poison damage each side has dealt so far in the fight on screen */
let dots = [{ burn: 0, poison: 0 }, { burn: 0, poison: 0 }];
function paintDots() {
  const el = document.getElementById('fv-dots');
  if (!el) return;
  el.innerHTML = ([0, 1] as const)
    .map((s) => {
      const d = dots[s];
      const parts = [d.burn ? `🔥 ${d.burn}` : '', d.poison ? `☠ ${d.poison}` : ''].filter(Boolean).join(' · ');
      return parts ? `<span class="s${s}" title="${esc(L('ดาเมจไฟ/พิษที่ทำได้', 'burn / poison damage dealt'))}">${esc(names[s])}: ${parts}</span>` : '';
    })
    .join('');
}
/** events already in the log, so a language change can re-write it */
let logHist: CombatEvent[] = [];
function describe(e: CombatEvent): string | null {
  // each side in its own colour, so "who lost HP" is never ambiguous
  const who = (s: number) => `<span class="who s${s}">${esc(names[s])}</span>`;
  /** English verb for side s: "You lose" / "Mochi-12 loses" */
  const vb = (s: number, he: string, you: string) => (names[s] === 'You' ? you : he);
  const varName = (side: number, id: string) => {
    const k = logBuilds?.[side]?.skills.find((x) => x.id === id);
    return k ? nodeOf(k).name : SKILLS[id]?.name ?? id;
  };
  switch (e.type) {
    case 'cast':
      return `${who(e.side)} ${L('ใช้', vb(e.side, 'uses', 'use'))} <b>${varName(e.side, e.skill)}</b> Lv${e.lv}${e.star3 ? ` <span class="lg-star">${L('★★★ ซ้ำ', '★★★ echo')}</span>` : e.echo ? L(' (ตีซ้ำ)', ' (echo)') : ''}${e.epic && !e.echo ? ` <span class="lg-epic">${L('◆ มหากาพย์', '◆ EPIC')}</span>` : ''}${e.from !== undefined ? ` <small class="muted">${L('🔗ต่อ', '🔗chain')}</small>` : ''}`;
    case 'damage': {
      const attacker = 1 - e.side;
      const src =
        e.src === 'burn'
          ? L('ไฟ', 'burn')
          : e.src === 'poison'
            ? L('พิษ', 'poison')
          : e.src === 'ult'
            ? L('ท่าไม้ตาย', 'the ultimate')
          : e.src === 'corrupted' || e.src === 'bloodmoon'
            ? e.src === 'corrupted' ? L('skill แปดเปื้อนของตัวเอง', 'a corrupted skill of their own') : L('จันทร์สีเลือด', 'the Blood moon')
          : e.src === 'fatigue'
            ? L('ความเหนื่อยล้า', 'fatigue')
            : logRefl.has(e)
              ? L(`หนามของ${esc(names[attacker])}`, names[attacker] === 'You' ? 'your thorns' : `the thorns of ${esc(names[attacker])}`)
              : varName(attacker, e.src);
      return `&nbsp;&nbsp;${who(e.side)} ${L('เสีย', vb(e.side, 'loses', 'lose'))} <b class="dmg">${e.amount}</b>${e.blocked ? L(` (โล่กัน ${e.blocked})`, ` (shield blocked ${e.blocked})`) : ''} ${L('จาก', 'from')}${L('', ' ')}${src}`;
    }
    case 'status':
      switch (e.status) {
        case 'freeze':
          return e.value > 0
            ? `&nbsp;&nbsp;${who(e.side)} ${L('ถูกแช่แข็ง', vb(e.side, 'is frozen for', 'are frozen for'))} ${(e.value / 10).toFixed(1)}${L(' วิ', 's')}`
            : `&nbsp;&nbsp;${who(e.side)} ${L('ต้านการแช่แข็ง', vb(e.side, 'resists the freeze', 'resist the freeze'))}`;
        case 'slow':
          return `&nbsp;&nbsp;${who(e.side)} ${L('ช้าลง', vb(e.side, 'is slowed', 'are slowed'))} ${e.value}%`;
        case 'rage':
          return `${who(e.side)} <b>${L('คลั่ง!', 'Rage!')}</b> ${L('พลังโจมตี', 'attack power')} +${e.value}`;
        case 'evade':
          return `&nbsp;&nbsp;${who(e.side)} ${L('หลบการตีได้', vb(e.side, 'dodges the hit', 'dodge the hit'))} 💨 (${L('เหลือ', 'left')} ${e.value})`;
        case 'shake':
          return `&nbsp;&nbsp;${who(e.side)} ${L('สลัดการแช่แข็ง/ช้าทิ้ง (ไม่ได้ใช้ skill 4 วิ)', vb(e.side, 'shakes off freeze/slow (no skill for 4s)', 'shake off freeze/slow (no skill for 4s)'))}`;
        case 'sure':
          return `&nbsp;&nbsp;${who(e.side)} ${L('หลบไม่ได้: การตีนี้ไม่พลาด', vb(e.side, "can't dodge: this hit never misses", "can't dodge: this hit never misses"))} 👁`;
        case 'dodge':
          return `&nbsp;&nbsp;${who(e.side)} ${L('ได้แต้มหลบ', vb(e.side, 'has dodge', 'have dodge'))} 💨${e.value}`;
        case 'poison':
          return `&nbsp;&nbsp;${who(e.side)} ${L('ติดพิษ', vb(e.side, 'is poisoned', 'are poisoned'))} ☠${e.value}${L('/วิ', '/s')}`;
        case 'haste':
          return `&nbsp;&nbsp;${who(e.side)} ${L('เร่งคูลดาวน์', vb(e.side, 'hastes', 'haste'))} ⏩${e.value}%`;
        case 'wound':
          return `&nbsp;&nbsp;${who(e.side)} ${L('แผลลึก ฟื้นน้อยลง', vb(e.side, 'is wounded: heals less', 'are wounded: heal less'))} ${e.value}%`;
        case 'cleanse':
          return e.value > 0 ? `&nbsp;&nbsp;${who(e.side)} ${L(`ล้างดีบัฟ ${e.value} อย่าง`, `${vb(e.side, 'cleanses', 'cleanse')} ${e.value} debuff${e.value === 1 ? '' : 's'}`)}` : null;
        case 'dispel':
          return e.value > 0 ? `&nbsp;&nbsp;${who(e.side)} ${L(`ถูกลบบัฟ ${e.value} อย่าง`, `${vb(e.side, 'loses', 'lose')} ${e.value} buff${e.value === 1 ? '' : 's'}`)}` : null;
        case 'delay':
          return e.value > 0
            ? `&nbsp;&nbsp;${who(e.side)} ${L('คูลดาวน์ถอยหลัง', 'cooldowns pushed back')} ${(e.value / 10).toFixed(1)}${L(' วิ', 's')}`
            : `&nbsp;&nbsp;${who(e.side)} ${L('ต้านการถ่วงเวลา', vb(e.side, 'resists the delay', 'resist the delay'))}`;
        default:
          return null;
      }
    case 'fatigue':
      return `<span class="muted">${L(`เหนื่อยล้า: ทั้งสองฝ่ายเสีย ${e.amount}`, `Fatigue: both sides lose ${e.amount}`)}</span>`;
    case 'ult': {
      const h = HEROES_BY_ID[e.hero];
      return `<b class="ult">★ ${who(e.side)} ${L('ใช้ท่าไม้ตาย', vb(e.side, 'unleashes', 'unleash'))} ${esc(h?.ult.name ?? e.hero)} Lv${e.lv}</b>`;
    }
    case 'end':
      return `<b>${e.winner === -1 ? L('เสมอ', 'Draw') : who(e.winner) + L(' ชนะ', vb(e.winner, ' wins', ' win'))}</b>`;
    default:
      return null;
  }
}
function addLog(e: CombatEvent) {
  logHist.push(e);
  if (e.type === 'damage' && (e.src === 'burn' || e.src === 'poison')) {
    dots[1 - e.side][e.src] += e.amount + e.blocked;
    paintDots();
  }
  if (logHist.length > 400) logHist.splice(0, logHist.length - 200);
  writeLog(e);
}
function writeLog(e: CombatEvent) {
  const line = describe(e);
  const el = document.getElementById('log');
  if (!line || !el) return;
  const li = document.createElement('li');
  li.innerHTML = `<span class="t">${(e.t / 10).toFixed(1)}</span> ${line}`;
  el.prepend(li);
  while (el.children.length > 80) el.lastElementChild?.remove();
}

// ---------- actions ----------
async function doFight() {
  const r = run!;
  if (busy) return;
  busy = true;
  const build = R.toBuild(r);
  lastBuild = build;
  lastDay = r.day;
  lastDamage = R.damageFor(r.day);
  lastHearts = Math.max(0, r.hp);
  let res: FightResponse;
  if (chainOn()) {
    await chainFightUi(r, build);
    return;
  }
  // the request can take seconds on mobile data: the FIGHT button says "Finding an opponent…" until the answer is in
  fightWait = true;
  if (view === 'shop') {
    // only the button changes: swap it alone (a whole shop render here was the longest frame of a fight's start on
    // phones, ~50 ms on a PC and 200-300 ms on a 4x slower CPU)
    const btns = $panel.querySelectorAll('.fightbtn[data-a="fight"]');
    if (btns.length) for (const b of btns) b.outerHTML = findingBtn();
    else render();
  }
  try {
    // playerId lets the server keep a profile for this browser (extra field; older servers ignore it)
    const body = { runId: r.id, name: playerName(), day: r.day, rating: r.rating, build, playerId: M.playerId(), rv: R.RUN_VERSION, ...(tutorialFight && r.day === 1 ? { tutorial: true } : {}), ...(r.day === 1 ? { mode: r.mode ?? 'casual', seed: r.seed, ...(r.rules ? { rules: r.rules } : {}), ...(r.event ? { event: r.event } : {}) } : {}) };
    tutorialFight = false;
    res = await api.fight(body as Parameters<typeof api.fight>[0]);
    fightWait = false;
    M.rememberFromFight(res);
    // the Daily Event the server fights this run under is the run's from now on (it refuses a stale or made-up claim,
    // e.g. a run picked days before its first fight): the shop and the chip follow it
    const srvEvent = cleanEvent(res.event);
    if (srvEvent) r.event = srvEvent;
    else if (r.event) {
      delete r.event;
      toast = L('อีเวนต์ของรอบนี้หมดเวลาแล้ว รอบนี้เล่นตามกฎปกติ', "This run's event has expired: the run plays by the usual rules");
    }
    if (res.shiny && !r.shiny) {
      r.shiny = true;
      toast = L(`✦ ${HEROES_BY_ID[r.hero].name} ของคุณเป็นร่างแสงจันทร์! (โอกาส 1 ใน 1024) ทุกคนที่เจอคุณจะเห็น`, `✦ Your ${HEROES_BY_ID[r.hero].name} is MOONLIT! (1 in 1024) Everyone who meets your build sees it`);
    }
    if (import.meta.env.DEV) {
      // the browser can re-run the exact fight from the seed — this is what makes replays shareable
      const local = simulate(build, res.opponent.build, res.seed, r.day, eventFightOpts(res.event, build, res.opponent.build));
      delete local.left;
      if (JSON.stringify(local) !== JSON.stringify(res.result)) console.warn('[arena] client/server sim mismatch');
    }
  } catch (err) {
    fightWait = false;
    // the server answered but did not take the fight (4xx): never fight offline then, say why and stay in the shop
    const m = /^(4\d\d) (.*)$/s.exec(err instanceof Error ? err.message : '');
    // the server takes a run's days in order, so a run with a day it never saw (fought here while the server was
    // down) is refused for good: such a run goes on against the local AI like that day did, instead of being stuck
    // in the shop on "days must be fought in order" (found with the playtest audit's stubs, 2026-12-06)
    const missedDay = !!m && m[1] === '409' && m[2].includes('days must be fought in order');
    if (m && !missedDay) {
      let why = m[2];
      let code = '';
      try {
        const j = JSON.parse(m[2]) as { error?: string; code?: string };
        why = j.error ?? why;
        code = j.code ?? '';
      } catch { /* plain text */ }
      if (code === 'not_offered' && r.mode === 'ranked' && !r.log.length) {
        // v5.1: a Ranked run must use the offer the server issued (a run picked before the update, or an offer that
        // was replaced): nothing was spent, so back to the pick with the server's offer
        console.warn('[arena] ranked offer not issued', why);
        run = null;
        saveRun();
        dropRankedOffer();
        toast = L('ฮีโร่แรงค์ชุดนี้ใช้ไม่ได้แล้ว (ไม่เสียตั๋ว) · เลือกใหม่จากชุดที่เซิร์ฟเวอร์สุ่มให้', 'This Ranked offer is no longer valid (no ticket spent) · pick again from the server’s offer');
        busy = false;
        view = 'title';
        render();
        return;
      }
      if (code === 'run_outdated') {
        // this tab is older than the server (the game was updated while it was open): the new page closes the run
        // properly (features/run-carry), this one can only ask for a reload
        toast = L('เกมอัปเดตแล้ว · รีโหลดหน้านี้เพื่อเล่นต่อ (รอบนี้จะถูกปิดให้ และคุณได้ของตามที่ชนะมา)', 'The game was updated · reload this page to go on (this run will be closed for you, and you keep what it earned)');
        busy = false;
        view = phaseView(r);
        render();
        return;
      }
      console.warn('[arena] the server did not take this fight', m[1], why);
      why = why.slice(0, 140);
      // 429: too fast, nothing is wrong with the build. 400 / 422: the build failed validation (validate.ts), the only
      // case where "change the build" helps. The rest (403 not your run, 409 run over / day already fought): the run's
      // state on the server differs from this tab's, which a reload or a new run settles
      if (m[1] === '429') toast = L('สู้ถี่เกินไป รอสักครู่แล้วกดสู้อีกครั้ง', 'Too many fights in a row, wait a moment and fight again');
      else if (m[1] === '400' || m[1] === '422')
        toast = L(`เซิร์ฟเวอร์ไม่รับ build นี้ (${why}) · ลองปรับ build แล้วสู้ใหม่ หรือเริ่มรอบใหม่`, `The server refused this build (${why}) · change the build and fight again, or start a new run`);
      else toast = L(`เซิร์ฟเวอร์ไม่รับไฟต์นี้ (${why}) · ลองรีโหลดหน้านี้ หรือเริ่มรอบใหม่`, `The server could not take this fight (${why}) · reload the page, or start a new run`);
      busy = false;
      view = phaseView(r);
      render();
      return;
    }
    console.warn(missedDay ? '[arena] the server missed an earlier day of this run, fighting a local AI' : '[arena] server unavailable, fighting a local AI', err);
    const seed = hashSeed(r.seed, 'offline', r.day, Date.now());
    const opp = randomAiBuild(r.day, seed, r.day <= 2 ? 'easy' : 'normal', r.day <= 2 ? r.hero : undefined, rulesOf(r).id);
    // the run's Daily Event holds against the local AI too (the same rule as the server's fights)
    const result = simulate(build, opp, seed, r.day, eventFightOpts(r.event, build, opp));
    delete result.left;
    res = {
      seed, day: r.day, result, won: result.winner === 0, rating: r.rating, offline: true, ...(r.event ? { event: r.event } : {}),
      // Thai like the server's AI names (shown through displayName)
      opponent: { name: `AI · ${withLang('th', () => HEROES_BY_ID[opp.hero].name)}`, ai: true, build: opp, rating: r.rating },
    };
    // said out loud as the fight starts (and again on the result): it used to be one grey line after the fight
    toast = missedDay
      ? L('ไฟต์ก่อนหน้าของรอบนี้ไปไม่ถึงเซิร์ฟเวอร์ · รอบนี้สู้ต่อกับ AI ในเครื่อง (รอบนี้เล่นต่อได้ แต่จะไม่ได้รางวัล)', 'An earlier fight of this run never reached the server · the run goes on against a local AI (you can play on, but this run will earn no rewards)')
      : OFFLINE_FIGHT();
  }
  last = res;
  // apply the result before the replay plays, so reloading mid-replay can't undo a loss
  r.rating = res.rating;
  // sim v20: the server revealed hidden marks (their kinds are its rolls)
  if (!(res as { offline?: boolean }).offline) r.online = true;
  const rev = (res as { revealed?: { idx: number; mark: string }[] }).revealed;
  lastReveal = [];
  if (Array.isArray(rev))
    for (const x of rev) {
      const k = r.skills[x.idx];
      if (k && R.MARKS.includes(x.mark as Mark)) {
        k.mark = x.mark as Mark;
        delete k.markHidden;
        lastReveal.push({ id: k.id, v: k.v, mark: k.mark });
      }
    }
  const nextRelics = (res as { nextRelics?: unknown }).nextRelics;
  const reRelics = (res as { nextRelicsRe?: unknown }).nextRelicsRe;
  const strs = (a: unknown[]) => a.filter((x): x is string => typeof x === 'string');
  if (Array.isArray(nextRelics))
    r.relicNext = { day: r.day + 1, ids: strs(nextRelics), ...(Array.isArray(reRelics) ? { re: reRelics.filter(Array.isArray).map(strs) } : {}) };
  R.recordResult(r, res.won, { opp: res.opponent.name, ai: res.opponent.ai, fightId: res.fightId }, res.result.winner === -1);
  saveRun();
  const oppInfo = res.opponent as FightResponse['opponent'] & { tier?: unknown };
  namesFn = () => [youName(), oppLabel(oppInfo)];
  names = namesFn();
  seedNames = ['คุณ', oppInfo.name];
  noteFight(r, res, build, lastDay);
  view = 'fighting';
  sfx('fight_start');
  setVoiceHero(r.hero);
  voice('fight');
  music('battle');
  render();
  playLast();
}

/** the server could not be reached (network error or 5xx), so the fight ran here against a local AI */
const OFFLINE_FIGHT = () => L('ติดต่อเซิร์ฟเวอร์ไม่ได้ · ไฟต์นี้สู้กับ AI ในเครื่อง (รอบนี้เล่นต่อได้ แต่จะไม่ได้รางวัล)', 'Could not reach the server · this fight is against a local AI (you can play on, but this run will earn no rewards)');
/** hidden marks the last fight's response revealed: shown as a moment on the result screen */
let lastReveal: { id: string; v: string; mark: Mark }[] = [];
function revealHTML() {
  return lastReveal
    .map((x) => `<div class="mk-reveal mk-${x.mark}" role="status"><i class="mk-c mk-big">${D.markGlyph(x.mark)}</i>
      <p><b>${L('ตราลึกลับเปิดแล้ว!', 'Hidden mark revealed!')}</b> ${L(`${esc(nodeOf(x).name)} ได้ตรา <b>${esc(R.MARK_INFO[x.mark].name)}</b>`, `${esc(nodeOf(x).name)} has the <b>${esc(R.MARK_INFO[x.mark].name)}</b> mark`)}<small>${esc(R.MARK_INFO[x.mark].desc)}</small></p></div>`)
    .join('');
}

/** Play the last fight of the run in the arena (first time, or again from the result screen). */
function playLast() {
  const res = last!;
  const build = lastBuild!;
  beginLog(res.result, [build, res.opponent.build]);
  // the server sends only events; re-run the same fight here to get per-tick cooldowns for the clock-wipe
  const traced = simulate(build, res.opponent.build, res.seed, lastDay, { trace: true, ...eventFightOpts(res.event, build, res.opponent.build) });
  const shown = traced.winner === res.result.winner ? { ...res.result, trace: traced.trace } : res.result;
  scene.play(
    {
      result: shown,
      left: { name: names[0], label: myFightLabel(names[0]), seedName: seedNames[0], build, card: RU.readCard(res.cards?.me), mine: true },
      right: { name: names[1], seedName: seedNames[1], build: res.opponent.build, card: RU.readCard(res.cards?.opp) },
    },
    addLog,
    () => {
      busy = false;
      // the day's clock stops here (daySize.ts): not for the guided first day, which is slow by design
      if (run && view === 'fighting' && !document.querySelector('.gd-root')) DS.closeDay(run.id, lastDay);
      view = 'result';
      // its own task, not inside the fight's last frame: the result screen is the heavy part (yield to the browser)
      setTimeout(() => view === 'result' && render(), 0);
    },
  );
}

function phaseView(r: R.RunState): View {
  return r.phase === 'shop' ? 'shop' : r.phase === 'relic' ? 'relic' : r.phase === 'lastchance' ? 'lastchance' : r.phase === 'mark' ? 'mark' : 'over';
}

/**
 * One Moon Duel or rematch (features/town/duelCard.ts): the server runs the fight between saved builds and answers
 * with it; it plays here as a replay, and its result screen says what the duel paid.
 */
async function duelGo(pick: { build: string } | { rematch: number }) {
  if (busy || view !== 'town' && view !== 'replayDone') return;
  busy = true;
  const before = DU.duel();
  track('duel_card', { act: 'rematch' in pick ? 'rematch' : before?.done ? 'practice' : 'go' });
  try {
    const r = chainOn() ? await (await import('../features/chain/socialChain')).chainDuelGo(pick) : await api.duelGo(M.playerId(), pick);
    DU.setDuel(r);
    if ('rematch' in pick) DC.rematchUsed(pick.rematch);
    farmAsked = false; // the town's wood moved
    duelOut = { ...r, ...('build' in pick ? { build: pick.build } : {}) };
    replay = r.fight;
    busy = false;
    playReplay();
  } catch (e) {
    busy = false;
    const code = /"code":"(\w+)"/.exec(String((e as Error).message))?.[1];
    toast =
      code === 'no_rematch' ? L('แก้มือไม่ได้แล้ว: build นั้นไม่อยู่แล้ว', 'That rematch is gone: the build is no longer saved')
      : code === 'no_build' ? L('build นั้นไม่อยู่แล้ว เลือกใหม่อีกครั้ง', 'That build is no longer saved: pick again')
      : code === 'practice_limit' ? L('วันนี้ฝึกซ้อมครบแล้ว', 'No more practice duels today')
      : L('เริ่ม duel ไม่ได้ ลองใหม่อีกครั้ง', 'Could not start the duel: try again');
    if ('rematch' in pick && code === 'no_rematch') DC.rematchUsed(pick.rematch);
    DU.staleDuel();
    duelOut = null;
    replay = null;
    view = 'town';
    render();
  }
}

async function openReplay(id: string) {
  try {
    replay = await api.replay(id);
  } catch {
    toast = L('ไม่พบ replay นี้', 'Replay not found');
    view = 'title';
    render();
    return;
  }
  playReplay();
}
/** Show the last Tower climb in the Tower scene: the tower from outside, the last floor's fight, then the tower view. */
async function openClimbShow() {
  const c = TU.lastClimb();
  if (!c || !TU.tower) return;
  const tower = await stage.needTower();
  if (view !== 'town' || !TU.tower) return;
  view = 'towerClimb';
  climbNow = '';
  climbGot = null;
  climbDrawer = false;
  bindClimbDrawer();
  // no team panel under the room (owner 2026-12-10: "try remove it"); the drawer lists the team
  tower.teamPanel = false;
  render();
  tower.play(
    { climb: c, info: TU.tower.floors },
    {
      onMode: (_mode, _n, text) => {
        climbNow = text;
        if (view === 'towerClimb') render();
      },
      // a counted climb's floor was won: its rewards on the scene until the next floor starts
      onLoot: (n, loot) => {
        climbGot = c.counted || c.taster ? { n, loot } : null;
        if (view === 'towerClimb') render();
      },
    },
  );
}
/** a floor of the Guild's town Tower is being shown (features/guild/tower.ts): the scene only, and the way back */
let climbNow = '';
/** the floor just won and what it gave (the floor reward panel) */
let climbGot: { n: number; loot: import('../../shared/towerLoot').FloorLoot | null } | null = null;
/** the screen the Knight demo goes back to */
let leaveDemoTo: View = 'town';

function renderTowerClimb() {
  const t = stage.tower!;
  const c = TU.lastClimb();
  // the climb is over (the whole tower in view): what it earned, on the scene itself, so a phone (drawer closed) sees it
  const done = c && t.mode === 'tower' ? TU.climbDoneHTML(c) : '';
  const room = t.mode === 'room';
  // the floor just won, while its room is still in view
  const got = room && climbGot && climbGot.n === t.roomN ? TU.floorGotHTML(climbGot.n, climbGot.loot) : '';
  // the detail panel is a drawer like the shop's skills (owner 2026-12-10: "hide it and show when hover only"): the
  // fight takes the width, a tab peeks in at the right edge, pointing at it (or tapping it) slides the panel out
  // Speed, Skip and feedback sit on the scene, outside the drawer, so a phone (where the drawer is closed) still sees
  // how to skip or speed up the climb
  const ctl = `<div class="tc-ctl">
    <button class="small speed-cycle" data-a="tcSpeed" aria-label="${esc(L(`ความเร็ว ${t.speed}x (กดเพื่อเปลี่ยน)`, `Speed ${t.speed}x (press to change)`))}">▶ ${t.speed}x</button>
    ${room || t.mode === 'intro' ? `<button class="small" data-a="tcSkip" data-key="Space">⏭ ${L('ข้าม', 'Skip')}</button>` : ''}
    ${feedbackBtnHTML('small ghost')}
  </div>`;
  return `<div class="fightv tclimbv tc-peek${climbDrawer ? ' tc-open' : ''}">
  <div class="fv-arena">${stageSlot(false, 'fv-slot')}${ctl}${done}${got}</div>
  <aside class="fv-side glass tc-drawer" id="tc-drawer" aria-label="${esc(L('รายละเอียดการปีน', 'Climb details'))}">
  <button class="tc-pk" data-a="tcDrawer" aria-expanded="${climbDrawer}" aria-controls="tc-drawer" title="${esc(L('รายละเอียดการปีน', 'Climb details'))}">${TU.climbPeekHTML(t.mode, t.roomN)}<span class="tc-pk-arrow" aria-hidden="true">◂</span></button>
  <div class="tc-body">
  <div class="tw tc-info">${TU.climbInfoHTML(t.mode, t.roomN)}</div>
  <p id="tc-now" class="small">${esc(climbNow)}</p>
  ${room || t.mode === 'intro' ? `<div class="actions"><button class="small" data-a="tcTower">🗼 ${L('ดูทั้งหอ', 'Tower view')}</button></div>` : ''}
  ${t.mode === 'tower' ? `<p class="small muted">${L('ลากขึ้นลงเพื่อดูแต่ละชั้น · แตะชั้นที่มีไฟเพื่อดูไฟต์', 'Drag up and down to see each floor · tap a lit floor to watch its fight')}</p>` : ''}
  <div class="actions"><button class="primary" data-a="tcBack" data-key="Enter Escape">${t.mode === 'tower' ? L('ดูผลและรางวัล', 'Result and rewards') : L('ข้ามไปดูผล', 'Skip to the result')}</button></div>
  </div>
  </aside>
  </div>`;
}
/** the climb's detail drawer: open while the mouse is on it, or after a tap on its tab (touch) */
let climbDrawer = false;
function setClimbDrawer(open: boolean) {
  climbDrawer = open;
  const v = $panel.querySelector('.tclimbv');
  v?.classList.toggle('tc-open', open);
  v?.querySelector('.tc-pk')?.setAttribute('aria-expanded', String(open));
}
let climbDrawerBound = false;
function bindClimbDrawer() {
  if (climbDrawerBound) return;
  climbDrawerBound = true;
  let closeT = 0;
  const inDrawer = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('.tclimbv .tc-drawer');
  $panel.addEventListener('pointerover', (ev) => {
    if (view !== 'towerClimb' || ev.pointerType !== 'mouse' || !inDrawer(ev.target)) return;
    clearTimeout(closeT);
    if (!climbDrawer) setClimbDrawer(true);
  });
  // the mouse away from it: back after a short grace (the page redraws during the climb, so this watches where the
  // pointer is rather than waiting for it to leave the element)
  document.addEventListener('pointermove', (ev) => {
    if (view !== 'towerClimb' || ev.pointerType !== 'mouse' || !climbDrawer) return;
    if (inDrawer(ev.target)) {
      clearTimeout(closeT);
      closeT = 0;
      return;
    }
    if (closeT) return;
    closeT = window.setTimeout(() => {
      closeT = 0;
      if (view === 'towerClimb' && climbDrawer && !$panel.querySelector('.tc-drawer:hover')) setClimbDrawer(false);
    }, 280);
  });
  // touch: a press outside the open drawer puts it back
  $panel.addEventListener('pointerdown', (ev) => {
    if (view !== 'towerClimb' || !climbDrawer || inDrawer(ev.target)) return;
    setClimbDrawer(false);
  }, { capture: true });
}

function playReplay() {
  if (!arenaUp(playReplay)) return;
  const f = replay!;
  if (!simCarries(f.v)) {
    toast = L('replay นี้มาจากเกมเวอร์ชันเก่า ดูซ้ำไม่ได้แล้ว', 'This replay is from an older version of the game and can no longer be played');
    replay = null;
    view = 'town';
    render();
    return;
  }
  // recomputed locally from the seed (a Tower part also from its start state)
  const t = f.tower;
  // a fight fought under a Daily Event replays with the same rule (both sides)
  const result = simulate(f.a.build, f.b.build, f.seed, f.day, { trace: true, ...(hexShow ? { pick: [hexPage!.sideOf(hexShow.res.replay.a), hexPage!.sideOf(hexShow.res.replay.b)] as [import('../../sim/combat').PickSide, import('../../sim/combat').PickSide] } : {}), ...(t ? { start: t.start, ...(t.stopAt ? { stopAt: t.stopAt } : {}), ...(t.fatigueAt ? { fatigueAt: t.fatigueAt } : {}) } : eventFightOpts(cleanEvent(f.event), f.a.build, f.b.build)) });
  replayResult = result;
  namesFn = () => replayNames(f);
  names = namesFn();
  seedNames = [f.a.name, f.b.name];
  view = 'replay';
  if (hexShow) hexPlays++;
  render();
  beginLog(result, [f.a.build, f.b.build]);
  const left = { name: names[0], label: myFightLabel(names[0]), seedName: seedNames[0], build: f.a.build, ...(hexShow ? { mine: true, team: hexShow.res.replay.a } : {}) };
  if (hexShow) for (const k of [0, 1] as const) inspectable(`f${k}`, () => hexSubject(k, result));
  const right = { name: names[1], seedName: seedNames[1], build: f.b.build, ...(hexShow ? { team: hexShow.res.replay.b } : {}) };
  const endLabel = t?.end === 'swap' ? L('สลับตัว', 'Tag out') : t?.end === 'time' ? L('หมดเวลา', 'Time') : undefined;
  // an Arena fight has no buttons: always twice the speed (an Ultimate still plays at its own)
  scene.speed = hexShow ? 2 : savedSpeed();
  scene.play({ result, left, right, ...(endLabel ? { endLabel } : {}), ...(hexShow ? { arena: true } : {}) }, addLog, () => {
    scene.speed = savedSpeed();
    view = 'replayDone';
    render();
  });
}

function onClick(ev: Event) {
  if (swallowClick) {
    swallowClick = false;
    return;
  }
  const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-a]');
  // shop: tap (or click) a card to select it → ghost + "+" targets in the list; tap elsewhere to let go
  // shop cards: one tap anywhere on the card buys it (its price button); with "hold to buy" on: tap = details,
  // hold = buy (bindHoldBuy), and the click that follows is not a second action
  // the phone's slot row with a mouse (touch is handled in slotRow.ts): a click on a skill = its details
  // a phone's skill list: a tap on a row (not its ⓘ) opens the skill's tree (owner 2026-12-15)
  const listRow = !el && view === 'shop' && run && phoneShop() ? (ev.target as HTMLElement).closest<HTMLElement>('.sv-drawer .skillrow[data-i]') : null;
  if (listRow) {
    const k = run!.skills[Number(listRow.dataset.i)];
    if (!k || treeOpen) return;
    hideTip();
    treeOpen = { id: k.id, cur: k.v, offer: null };
    render();
    return;
  }
  const srSlot = !el && view === 'shop' ? (ev.target as HTMLElement).closest<HTMLElement>('.slot-row .sr-slot') : null;
  if (srSlot) return openSheet(`g:${srSlot.dataset.si}`);
  const tapCard = !el && view === 'shop' && run ? (ev.target as HTMLElement).closest<HTMLElement>('.shopv .shop .card.offer') : null;
  if (tapCard) {
    // a phone: only the card's own buttons act (Buy, ⓘ, the lock): a card is dragged, and a touch that ended a drag
    // or a swipe must not buy it (owner 2026-12-15)
    if (phoneShop()) return;
    if (holdToBuy() || (ev.target as HTMLElement).closest('.kw, .pchip, [data-kw], [data-ttxt], .cx-q-link')) return;
    const btn = tapCard.querySelector<HTMLButtonElement>('button.buy');
    if (!btn) return;
    if (btn.disabled) {
      keeperSayNow(btn.textContent?.replace(/\s+/g, ' ').trim() || L('ซื้อไม่ได้ตอนนี้', 'Can’t buy that now'), 'sad');
      nudgeHold(tapCard);
      return;
    }
    btn.click();
    return;
  }
  // end screen: a tap anywhere (not on a control) during the reveal shows everything at once
  if (view === 'over' && RF.revealing() && !(ev.target as HTMLElement).closest('a, button, summary')) {
    RF.skip();
    render();
    return;
  }
  if (!el || (el as HTMLButtonElement).disabled) return;
  const a = el.dataset.a!;
  // farm buttons talk to the server, then redraw with the answer
  // account store buttons (Seal tray, stash, Hero Book): same as the farm ones
  if (a === 'glossary') {
    FS.openGlossary();
    return;
  }
  if (a === 'stepsHide') {
    FS.hideSteps();
    render();
    return;
  }
  if (a === 'defenseClose') {
    DC.closeDefenseCard();
    render();
    return;
  }
  // Moon Duel (features/town/duelCard.ts): the row's button, a build of the list, a rematch, "again" on the result
  if (a === 'duelOpen') {
    const one = DU.tapDuel();
    if (one) void duelGo({ build: one });
    else render();
    return;
  }
  // Moon Gift (features/town/dailyGift.ts): claim (the Today row or the window), open the week, close
  if (a === 'giftClaim') {
    (el as HTMLButtonElement).disabled = true;
    void DG.claimGift(() => {
      if (view === 'town') render();
    }).then((msg) => {
      if (msg) toast = msg;
      else sfx('pickup');
      if (view === 'town') render();
    });
    return;
  }
  if (a === 'giftOpen') {
    DG.openGift();
    render();
    return;
  }
  if (a === 'duelGo') return void duelGo({ build: el.dataset.i ?? '' });
  if (a === 'duelRematch') return void duelGo({ rematch: Number(el.dataset.i) });
  if (a === 'duelPlay') {
    track('duel_card', { act: 'play' });
    view = arenaView();
    render();
    return;
  }
  if (a === 'farmRetry') {
    // the town could not be fetched (FU.loadStateHTML): ask again, the cards say "Loading…" meanwhile
    farmAsked = true;
    farmFetchedAt = Date.now();
    void FU.loadFarm(() => {
      farmTried = true;
      if (view === 'town' || view === 'title') render();
      resumeReplay();
    });
    render();
    return;
  }
  if (a.startsWith('mkt')) {
    // tabs, chips, the item's sheet and the confirm steps only change the view
    if (MK.marketUi(a, el)) return render();
    (el as HTMLButtonElement).disabled = true;
    void MK.marketAction(a, el).then((msg) => {
      if (msg) toast = msg;
      render();
    });
    return;
  }
  if (a === 'climbShow') {
    void openClimbShow();
    return;
  }
  if (a === 'tcDrawer') {
    bindClimbDrawer();
    setClimbDrawer(!climbDrawer);
    return;
  }
  if (a === 'tcSpeed') {
    const t = stage.tower!;
    t.speed = t.speed >= 4 ? 1 : t.speed * 2;
    render();
    return;
  }
  if (a === 'tcSkip') {
    if (stage.tower?.mode === 'intro') stage.tower.toTower();
    else stage.tower?.skipFight();
    return;
  }
  if (a === 'tcTower') {
    stage.tower?.toTower();
    return;
  }
  if (a === 'tcBack') {
    view = 'town';
    render();
    return;
  }
  if (a.startsWith('tower')) {
    if (a === 'towerClimb') (el as HTMLButtonElement).disabled = true;
    const before = TU.lastClimb();
    void TU.towerAction(a, el).then((msg) => {
      if (msg) toast = msg;
      // after a climb: worn Seals / Kit and the board; a retry: the page again
      if (a === 'towerClimb' || a === 'towerRetry') {
        vaultAsked = false;
        void TU.loadTower(() => {
          if (view === 'town') render();
        }, true);
      }
      // a new climb (or the taster) plays in the Tower scene
      if ((a === 'towerClimb' || a === 'towerTaster') && TU.lastClimb() !== before && view === 'town') void openClimbShow();
      else render();
    });
    if (a !== 'towerClimb') render();
    return;
  }
  if (a.startsWith('book')) {
    // the build popup closes from its button or the dark backdrop, not from clicks inside it
    if (a === 'bookClose' && el.classList.contains('modal') && ev.target !== el) return;
    if (BV.bookAction(a, el.dataset.i ?? '')) {
      render();
      return;
    }
  }
  if (a.startsWith('vault')) {
    (el as HTMLButtonElement).disabled = true;
    void VU.vaultAction(a, el).then((msg) => {
      // keeping or dropping a waiting build ends its compare popup
      if (a === 'vaultKeep' || a === 'vaultDrop') BV.closeBuildPop();
      if (msg) toast = msg;
      if (a === 'vaultClaim') sfx('pickup');
      render();
    });
    return;
  }
  if (a.startsWith('wr')) {
    // Dressing Room: taps redraw at once; Save waits for the server (its toast says what happened)
    if (a === 'wrSave') (el as HTMLButtonElement).disabled = true;
    void RM.wardrobeAction(a, el.dataset.i ?? '').then((msg) => {
      if (msg) toast = msg;
      render();
    });
    return;
  }
  if (a.startsWith('gt') || /^(tw|hm|rt)[A-Z]/.test(a)) {
    (el as HTMLButtonElement).disabled = true;
    sfx('click');
    void GT.guildAction(a, el.dataset.i ?? '').then((r) => {
      if (r.toast) toast = r.toast;
      if (r.goto !== undefined) selected = r.goto;
      if (view === 'town') render();
    });
    return;
  }
  if (a.startsWith('farm')) {
    (el as HTMLButtonElement).disabled = true;
    const before = FU.farm;
    void FU.farmAction(a, el).then((msg) => {
      VU.syncWallet(FU.farm); // the Seal tray's prices read the same stardust and crystal
      // a collect that took a worker past a 10th mastery level: say it (farmUI.ts masteryUps)
      const up = FU.masteryUps(before, FU.farm);
      if (up) {
        msg = msg ? `${msg} · ${up}` : up;
        track('mastery_up', { n: 1 });
      }
      if (msg) toast = msg;
      if (a === 'farmCollect') sfx('reroll');
      render();
    });
    return;
  }
  // a shop card is bought by holding it: a plain mouse / touch click on its button only explains that
  // (keyboard Enter / Space = a click with detail 0 buys at once; the hold handler sets holdPass for its own click)
  if (holdToBuy() && HOLD_ACTIONS.has(a) && el.closest('.shopv .shop') && !el.closest('.modal') && (ev as MouseEvent).detail > 0 && !holdPass) {
    keeperSayNow(L('กดค้างไว้จนเต็มนะ แล้วจะได้ของ!', 'Hold it until it fills up!'), 'talk');
    nudgeHold(el.closest<HTMLElement>('.card'));
    return;
  }
  if (HOLD_ACTIONS.has(a) && el.closest('.shopv .shop') && performance.now() - shelfMovedAt < SHELF_SETTLE_MS) return;
  // the tree window closes from its button or a click on the dark backdrop, not from clicks inside it
  if ((a === 'treeClose' || a === 'branchClose' || a === 'townClose' || a === 'lbBuildClose' || a === 'giftClose' || a === 'welcomeClose' || a === 'weekClose') && el.classList.contains('modal') && ev.target !== el) return;
  const arg = el.dataset.i ?? '';
  const n = Number(arg);
  let err: string | null = null;
  // on chain, actions with a random outcome are rolled by the program (request + VRF callback)
  if (chainOn() && run && CHAIN_ROLL[a]) {
    const [code, aa] = CHAIN_ROLL[a](n, arg);
    void chainRollUi(code, aa, a);
    return;
  }
  if (a !== 'replay') replayWaiting = null; // any other tap: a "Play again" that was waiting for the store is off
  switch (a) {
    case 'start':
      if (chainOn()) {
        void chainStart(arg);
        return;
      }
      startHero(arg);
      return;
    case 'drawer':
      setDrawer(!drawerOpen);
      peekBlockedUntil = drawerOpen ? 0 : performance.now() + PEEK_BLOCK_MS;
      return;
    case 'shopPage':
      goShopPage(shopPage + n);
      return;
    case 'shopPageTo':
      goShopPage(n);
      return;
    case 'splashClose':
      closeSplash();
      return;
    case 'heroFocus':
      if (pickFocus !== arg) pickFocusDom(arg);
      return;
    case 'heroBack':
      // Back / Escape with a window open over the hero closes that window first
      if (pickPeek) pickPeekDom(null);
      else pickFocusDom(null);
      return;
    case 'heroPeek':
      // the same button again closes it
      pickPeekDom(pickPeek === arg || (arg !== 'info' && arg !== 'stats') ? null : arg);
      return;
    case 'pickRules':
      if (launching) return;
      pickRules = arg === 'sprint' ? 'sprint' : 'classic';
      pickHex = false;
      store(RULES_KEY, pickRules);
      break;
    case 'pickMode':
      if (launching) return;
      pickMode = arg === 'ranked' ? 'ranked' : 'casual';
      store('mochi.mode', pickMode);
      // a Ranked offer shown earlier may have been used in another tab: check it again (same offer = no re-render)
      if (pickMode === 'ranked' && rankedSeed !== null && rankedAsk !== 'loading') askRankedOffer();
      break;
    case 'moonOpen': {
      if (launching || runActive()) return;
      // small screens: the moon steps to the next mode, in the sky (no zoom; modeMoon.ts skySwitch)
      if (MM.skySwitch()) {
        const ms = moonModes();
        setMoonMode(ms[(ms.indexOf(moonMode()) + 1) % ms.length]);
        break;
      }
      if (pickFocus) pickFocusDom(null);
      MM.openMoon($panel, render);
      return;
    }
    case 'moonSet':
      // the small screens' mode switch in the sky
      if (launching || runActive() || !MM.isMoonMode(arg)) return;
      if (arg === moonMode()) return;
      setMoonMode(arg);
      break;
    case 'moonPick':
    case 'moonClose': {
      if (launching) return;
      const want: MM.MoonMode = a === 'moonPick' && MM.isMoonMode(arg) ? arg : moonMode();
      MM.closeMoon($panel, () => setMoonMode(want), render);
      return;
    }
    case 'chainDraw':
      if (pickMode === 'ranked' && !FU.outOfRuns()) chainRankedAsk = true;
      break;
    case 'rankedRetry':
      if (rankedAsk === 'error') rankedAsk = 'idle';
      break;
    case 'resume':
      view = phaseView(run!);
      break;
    case 'lastResults':
      if (!run || (run.phase !== 'won' && run.phase !== 'dead')) return;
      view = 'over';
      break;
    case 'home':
      if (run && (run.phase === 'won' || run.phase === 'dead')) run = null;
      view = 'title';
      break;
    case 'replay':
      replayGo(arg === 'town' ? 'town' : 'end');
      return;
    case 'overDetails':
      overDetails = !overDetails;
      break;
    case 'town':
      if (run && (run.phase === 'won' || run.phase === 'dead')) run = null;
      farmAsked = false; // fresh farm numbers on every visit
      selected = null;
      view = 'town';
      break;
    case 'townClose':
      selected = null;
      restoreOpen = false;
      break;
    case 'giftClose':
      DG.closeGift();
      break;
    case 'welcomeClose':
      WB.closeWelcome('close');
      break;
    case 'weekClose':
      FW.closeWeekDone();
      break;
    case 'welcomeCollect': {
      // the sheet's one button: collect everything ready, then claim today's Moon Gift (its window plays the stamp)
      WB.closeWelcome('collect');
      const r = FU.readyTotal();
      const gift = DG.giftWaiting();
      void (async () => {
        if (r.wood + r.ore + r.crystal > 0) {
          const before = FU.farm;
          const got = await FU.farmAction('farmCollectAll', el);
          const up = FU.masteryUps(before, FU.farm);
          const msg = got && up ? `${got} · ${up}` : got || up;
          VU.syncWallet(FU.farm);
          if (msg) toast = msg;
          else sfx('reroll');
        }
        if (gift) {
          const msg = await DG.claimGift(() => {
            if (view === 'town') render();
          });
          if (msg) toast = msg;
          else sfx('pickup');
        }
        if (view === 'town') render();
      })();
      break;
    }
    case 'todaySheet':
      todayOpen = !todayOpen;
      break;
    case 'townTab':
      todayOpen = false;
      townTab = arg === 'today' || arg === 'idle' ? arg : null;
      townTabPicked = wideTown();
      break;
    case 'townRestore':
      restoreOpen = true;
      break;
    case 'eventInfo': {
      // the shop's event chip: the run's Daily Event in words
      const ev = run && cleanEvent(run.event);
      if (ev) {
        const e = DE.eventLine(ev);
        toast = `${e.icon} ${e.name}: ${e.fx}`;
      }
      break;
    }
    case 'goto':
      todayOpen = false; // a row's button in Today's sheet opens its place: the sheet is done
      // a building link from another screen (the hero pick's Hero Hall link) goes to the town first
      if (view !== 'town') view = 'town';
      if (arg === 'hall' && selected !== 'hall') vaultAsked = false; // fresh Seal tray each visit (offers expire)
      if (arg === 'tower' && selected !== 'tower') towerAsked = vaultAsked = false; // fresh floors, climbs left and worn items
      if (arg === 'market' && selected !== 'market') marketAsked = false; // fresh prices
      selected = arg;
      stage.town.focus(arg);
      restoreOpen = false;
      {
        const w = TH.landmarkWorld(arg);
        if (w) panToWorld(w[0], w[1]);
      }
      break;
    case 'pickForMe':
      pickForMeNow();
      return;
    case 'leave': {
      // "Leave for now" on a fight's result: to the town, the run stays exactly as it is (saved after every action)
      // and Play / the Today card's first row resume it. Nothing here ends, concedes or drops a run.
      const r = run;
      if (!r || !runActive()) return;
      track('run_leave', { day: waitingDay(r) });
      DS.pageToast(DS.leftText(waitingDay(r)));
      DS.saveDayClock();
      farmAsked = false; // fresh farm numbers on every visit
      selected = null;
      view = 'town';
      break;
    }
    case 'enterArena':
      if (runActive() && el.dataset.daycard) track('day_card_tap', { day: waitingDay(run!), src: el.dataset.daycard });
      // the Today card's Ranked row opens the hero pick on Ranked
      if (arg === 'ranked' && !runActive()) {
        pickMode = 'ranked';
        store('mochi.mode', pickMode);
        view = 'title';
        break;
      }
      view = arenaView();
      if (GT.guildTown()) void GT.guildAction('gtGo', 'arena').then((r) => {
        if (r.goto) selected = r.goto;
        if (view === 'town') render();
      });
      break;
    case 'buy':
      err = buyOffer(n, null, el.dataset.v || undefined);
      branchOpen = null;
      break;
    case 'branchOpen':
      if (!run?.shop[n]) return;
      branchOpen = n;
      render();
      return;
    case 'branchClose':
      branchOpen = null;
      render();
      return;
    case 'relicReroll':
      err = R.rerollRelic(run!);
      if (!err) sfx('reroll');
      break;
    case 'relic':
      err = R.pickRelic(run!, n);
      if (!err) view = phaseView(run!);
      break;
    case 'pickGo':
      goToPick($panel);
      return;
    case 'buyAt': {
      const pos = Number(el.dataset.pos);
      err = buyOffer(n, pos >= 0 ? pos : null);
      break;
    }
    case 'reroll':
      err = R.reroll(run!);
      break;
    case 'sell':
      sellSkill(n, el.getBoundingClientRect());
      return;
    case 'sheetMove': {
      const from = treeOpen?.own;
      if (from === undefined || !run) return;
      R.moveSkill(run, from, n < 0 ? -1 : 1);
      treeOpen!.own = Math.max(0, Math.min(run.skills.length - 1, from + n));
      coachDone('order');
      break;
    }
    case 'sheetSell': {
      treeOpen = null;
      const row = $panel.querySelector(`.skillrow[data-i="${n}"]`);
      sellSkill(n, (row ?? el).getBoundingClientRect());
      return;
    }
    case 'sheetBuy':
      treeOpen = null;
      err = buyOffer(n, null);
      if (!err) sfx('buy');
      break;
    case 'sheetBranch':
      treeOpen = null;
      if (!run?.shop[n]) return;
      branchOpen = n;
      render();
      return;
    case 'coachX':
      coachDone(arg as CoachKey);
      el.closest('.coach')?.remove();
      return;
    case 'up':
    case 'down':
      R.moveSkill(run!, n, a === 'up' ? -1 : 1);
      break;
    case 'slot':
      err = R.buySlot(run!);
      break;
    case 'cardInfo':
      // the shop card's ⓘ (phones): its details sheet, the same one a long press opens
      if (arg && !treeOpen) openSheet(arg);
      return;
    case 'lock':
      err = R.toggleLock(run!, n);
      break;
    case 'wish': {
      const w = R.wish(run!);
      if ('err' in w) err = w.err;
      else {
        shelfMovedAt = performance.now(); // an upgrade wish can take its skill's card off the shelf
        const k = run!.skills[w.idx];
        const nm = run!.skills.filter((x) => x.mark || x.markHidden).length;
        toast = k.markHidden
          ? L(`🌙 ${nodeOf(k).name} ได้ตราลึกลับ · ชนิดเปิดหลังสู้ครั้งถัดไป · ตรา ${nm}/${D.MARK_MAX}`, `🌙 ${nodeOf(k).name} gets a hidden mark · revealed after your next fight · marks ${nm}/${D.MARK_MAX}`)
          : w.mark
          ? L(`🌙 ${nodeOf(k).name} ได้ตรา${R.MARK_INFO[w.mark].name}: ${R.MARK_INFO[w.mark].desc} · ตรา ${nm}/${D.MARK_MAX}`, `🌙 ${nodeOf(k).name} gets the ${MARKS_EN[w.mark].name} mark: ${MARKS_EN[w.mark].desc} · marks ${nm}/${D.MARK_MAX}`)
          : `${L('🌙 พรจันทร์', '🌙 Moon Wish')}: ${nodeOf({ id: k.id, v: w.from }).name} Lv${lvOf(w.from)} → ${nodeOf(k).name} Lv${lvOf(k.v)}`;
      }
      break;
    }
    case 'tree':
      if (!SKILLS[arg]) return;
      treeOpen = { id: arg, cur: el.dataset.own === '1' ? (el.dataset.cur ?? '') : null, offer: el.dataset.offer || null };
      render();
      return;
    case 'treeClose':
      treeOpen = null;
      render();
      return;
    case 'concede':
      confirmConcede = true;
      break;
    case 'concedeNo':
      confirmConcede = false;
      break;
    case 'concedeYes':
      confirmConcede = false;
      R.concede(run!);
      if (chainOn()) chainFinishUi();
      if (view === 'fighting') {
        scene.idle(null); // stop the replay
        busy = false;
      }
      view = 'over';
      break;
    case 'fight': {
      // simple mode, once a day: gold left and a card you can buy → point at it instead of fighting
      const r = run;
      const canBuy = r ? r.shop.map((_, i) => i).filter((i) => !offerWhy(r, i)) : [];
      if (r && canBuy.length && !showingDetail() && goldNudgeDay !== r.day) {
        goldNudgeDay = r.day;
        nudgeBuy(canBuy);
        return;
      }
      void doFight();
      return;
    }
    case 'more': {
      // simple mode result: open the full numbers in place
      const main = (ev.target as HTMLElement).closest('.rv-main');
      main?.classList.add('more');
      return;
    }
    case 'speed': {
      // one button cycles 1x → 2x → 4x → 1x (still remembered for the next visit)
      const next = n >= 4 ? 1 : n * 2;
      scene.speed = next;
      try {
        localStorage.setItem(SPEED_KEY, String(next));
      } catch {
        /* private mode: this visit only */
      }
      document.querySelectorAll<HTMLElement>('[data-a="speed"]').forEach((b) => {
        b.dataset.i = String(next);
        b.textContent = `▶ ${next}x`;
        b.setAttribute('aria-label', L(`ความเร็ว ${next}x (กดเพื่อเปลี่ยน)`, `Speed ${next}x (press to change)`));
      });
      return;
    }
    case 'skip':
      scene.skip();
      return;
    case 'next':
      view = phaseView(run!);
      break;
    case 'lc':
      R.chooseLastChance(run!, arg as R.LastChanceOption);
      view = phaseView(run!);
      break;
    case 'mark':
      err = R.applyMark(run!, n);
      view = phaseView(run!);
      break;
    case 'hexGo':
      openHex();
      return;
    case 'hexNew':
      // the waiting run is only given up when a new one starts
      hexSaved = null;
      break;
    case 'hexNext': {
      if (curtainOn() || !hexShow) return;
      const { back, run: r } = hexShow;
      curtain(() => {
        replay = null;
        view = 'hexRun';
        render();
        back();
      }, '🌙', hexOver() ? '' : L(`รอบที่ ${r.round}`, `Round ${r.round}`));
      return;
    }
    case 'replayAgain':
      playReplay();
      return;
    case 'rewatch':
      if (!last || !lastBuild || busy) return;
      busy = true;
      view = 'replay';
      render();
      playLast();
      return;
    case 'profile':
      profileData = null; // refresh on every visit
      view = 'profile';
      break;
    case 'chainName':
      void CU.askName();
      return;
    case 'chainProfile':
      void CU.openChainProfile();
      return;
    case 'leaderboard':
      // the Ranked tab is empty for a player who never played Ranked: such a player lands on Today (runs of both
      // modes), until they pick a tab themselves
      if (!lbPicked) lbPeriod = playedRanked() ? 'moon' : 'day';
      lbData = null;
      lbLoading = false;
      view = 'leaderboard';
      break;
    case 'rename': {
      const input = $panel.querySelector<HTMLInputElement>('#pname');
      const nm = input?.value.trim() ?? '';
      if (!nm) {
        toast = L('พิมพ์ชื่อก่อนนะ', 'Type a name first');
        break;
      }
      (el as HTMLButtonElement).disabled = true;
      void M.renameMe(nm).then((r) => {
        if (r.name) {
          store(NAME_KEY, r.name); // the next fights and runs carry it too
          if (profileData) profileData.name = r.name;
          lbData = null; // the leaderboard shows the new name on the next visit
          toast = L(`เปลี่ยนชื่อเป็น ${r.name} แล้ว`, `You are now ${r.name}`);
        } else toast = r.error === 'offline' ? L('ออฟไลน์อยู่ ลองใหม่อีกครั้ง', 'You are offline, try again') : L('เปลี่ยนชื่อไม่สำเร็จ: ', 'Could not change the name: ') + r.error;
        if (view === 'profile') render();
      });
      return;
    }
    case 'pickTitle':
    case 'pickBadge': {
      const rk = profileData?.rank;
      if (!rk) return;
      let look: { title?: TitleId | ''; badges?: BadgeId[] };
      if (a === 'pickTitle') look = { title: (arg ?? '') as TitleId | '' };
      else {
        const cur = rk.card.badges.map((b) => b.id);
        const id = arg as BadgeId;
        look = { badges: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(0, 3) };
      }
      (el as HTMLButtonElement).disabled = true;
      void RU.setLook(M.playerId(), look).then((r) => {
        if (r.rank && profileData) {
          const card = profileData.rank ? { ...r.rank.card } : r.rank.card;
          profileData.rank = { ...r.rank, card };
          lbData = null;
        } else toast = r.error === 'offline' ? L('ออฟไลน์อยู่ ลองใหม่อีกครั้ง', 'You are offline, try again') : L('บันทึกไม่สำเร็จ: ', 'Could not save: ') + r.error;
        if (view === 'profile') render();
      });
      return;
    }
    case 'lbBuild':
      lbBuildRank = n;
      break;
    case 'lbBuildClose':
      lbBuildRank = null;
      break;
    case 'chainLast':
      void watchChainLast();
      return;
    case 'lbPeriod':
      if (arg !== 'moon' && arg !== 'day' && arg !== 'tower') return;
      lbBuildRank = null;
      lbPeriod = arg;
      lbPicked = true;
      lbData = null;
      lbLoading = false;
      break;
    case 'shareCard':
    case 'saveCard': {
      if (!run || run.phase !== 'won') return;
      const d = cardData(run);
      const btn = el as HTMLButtonElement;
      btn.disabled = true;
      const done = (how: string) => {
        btn.disabled = false;
        // shared (the share sheet), saved (a download) or failed; `src` says which button
        track('share_card', { action: how, src: a === 'saveCard' ? 'save' : 'share' });
        if (how === 'failed') {
          toast = L('ทำรูปการ์ดไม่สำเร็จ', 'Could not make the card image');
          render();
        }
      };
      if (a === 'saveCard') void saveCard(d).then(done);
      else void shareCard(d, d.sprint
        ? L(`โมจิของฉันจบสปรินต์ดวงจันทร์ใน Mochi Moon! ${location.origin}`, `My mochi cleared a Moon Sprint in Mochi Moon! ${location.origin}`)
        : L(`โมจิของฉันได้มงกุฎดวงจันทร์ใน Mochi Moon! ${location.origin}`, `My mochi won the moon crown in Mochi Moon! ${location.origin}`)).then(done);
      return;
    }
    case 'saveBuild': {
      if (!run || (run.phase !== 'won' && run.phase !== 'dead')) return;
      const btn = el as HTMLButtonElement;
      btn.disabled = true;
      void saveBuildCard(buildCardImage(run)).then((how) => {
        btn.disabled = false;
        if (how === 'failed') {
          toast = L('ทำรูปการ์ดไม่สำเร็จ', 'Could not make the card image');
          render();
        }
      });
      return;
    }
    case 'leaveReplay':
      if (replay?.id === CHAIN_LAST) {
        // the chain run's last fight: back to the run (the page keeps its address)
        replay = null;
        view = run ? phaseView(run) : 'town';
        break;
      }
      history.replaceState(history.state, '', location.pathname);
      replay = null;
      duelOut = null;
      view = 'town';
      break;
    default:
      return;
  }
  if (err) {
    toast = runErr(err);
    afterRender = null;
  } else if (a === 'buy' || a === 'buyAt') sfx('buy');
  else if (a === 'reroll' || a === 'wish') sfx(a);
  else if (a === 'lock') sfx('lock');
  if (view === 'shop') {
    if (err) [keeperLine, keeperMood] = [runErr(err), 'sad'];
    else if (a === 'buy' || a === 'buyAt' || a === 'wish' || a === 'sheetBuy') {
      // the drawer stays as it was (it used to slide over the cards): the new icon pops in its tab instead
      [keeperLine, keeperMood] = [pickOne([L('ขอบคุณจ้า! ♪', 'Thank you! ♪'), L('เลือกได้ดีมาก!', 'Great pick!'), L('ตัวนี้เก่งนะ!', 'That one’s a good one!')]), 'happy'];
    } else if (a === 'slot') [keeperLine, keeperMood] = [L('ช่องใหม่! ใส่ skill เพิ่มได้แล้ว', 'More room! One more skill fits now'), 'happy'];
    else if (a === 'reroll') [keeperLine, keeperMood] = [L('ของใหม่มาแล้ว!', 'New stock coming up!'), 'talk'];
  }
  saveRun();
  render();
  // the hero in the shop arena reacts (happy hop on a buy, sad wobble on a sell)
  if (!err && view === 'shop') {
    if (a === 'buy' || a === 'buyAt' || a === 'wish' || a === 'slot') scene.react('buy');
    else if (a === 'reroll') scene.react('reroll');
  }
}

/** Hero pick: pointing at (or focusing) a hero card shows that hero in the arena. */
function onPreview(ev: Event) {
  if (view !== 'title' || $panel.querySelector('.pickv')) return; // the card hero select previews on tap instead
  const card = (ev.target as Element).closest?.<HTMLElement>('[data-a="start"]');
  const id = card?.dataset.i;
  if (!id || id === previewHero) return;
  previewHero = id;
  scene.idle(id, pickLook(id));
  scene.react('pick');
  $panel.querySelectorAll('[data-a="start"]').forEach((b) => b.classList.toggle('previewing', b === card));
}

// ---------- tooltip ----------
let $tip: HTMLElement | null = null;
let tipKey = '';
function showTip(key: string, x: number, y: number) {
  if (!$tip) {
    $tip = document.createElement('div');
    $tip.className = 'tooltip';
    document.body.appendChild($tip);
  }
  if (key !== tipKey) {
    const html = key.startsWith('raw:') ? key.slice(4) : tipFor(key);
    if (!html) return hideTip();
    $tip.innerHTML = html;
    tipKey = key;
  }
  $tip.style.display = 'block';
  const r = $tip.getBoundingClientRect();
  const left = Math.min(window.innerWidth - r.width - 8, x + 16);
  const top = y + 16 + r.height > window.innerHeight ? y - r.height - 12 : y + 16;
  $tip.style.left = `${Math.max(8, left)}px`;
  $tip.style.top = `${Math.max(8, top)}px`;
}
function hideTip() {
  if ($tip) $tip.style.display = 'none';
  tipKey = '';
}

/** shop card under the pointer → light up the list rows it would connect to (-1 = none) */
function offerHints(ev: PointerEvent) {
  if (view !== 'shop') return;
  const card = (ev.target as Element).closest?.('.card.offer[data-tip^="s:"]') as HTMLElement | null;
  // with a card selected (tap-to-place) its hints stay on while the pointer is elsewhere
  showHints($panel, run, card ? Number(card.dataset.tip!.slice(2)) : picked);
}

function onHover(ev: PointerEvent) {
  if (ev.pointerType !== 'mouse') return;
  if (dragging || shopDragging) return hideTip();
  offerHints(ev);
  // a keyword chip explains its keyword (anywhere: shop, lists, hero hall)
  const kw = (ev.target as Element).closest?.('[data-kw]') as HTMLElement | null;
  if (kw) return showTip('raw:' + kwTip(kw.dataset.kw as Keyword), ev.clientX, ev.clientY);
  const tt = (ev.target as Element).closest?.('[data-ttxt]') as HTMLElement | null;
  if (tt) return showTip('raw:' + tt.dataset.ttxt, ev.clientX, ev.clientY);
  const el = (ev.target as Element).closest?.('[data-tip]') as HTMLElement | SVGElement | null;
  // the shop's cards and skills; a Hero Book build's skills on any screen
  if (el && (view === 'shop' || /^[bk]:/.test(el.dataset.tip!))) showTip(el.dataset.tip!, ev.clientX, ev.clientY);
  else hideTip();
}

function onPointerDown(ev: PointerEvent) {
  if (ev.pointerType === 'mouse') return;
  // a phone's shop card: a touch on it is a swipe (or its buttons): no glow, no tooltip
  if (ev.pointerType === 'touch' && phoneShop() && (ev.target as Element).closest?.('.shopv .carousel .card.offer')) return hideTip();
  offerHints(ev);
  if ((ev.target as Element).closest?.('[data-drag]')) return hideTip();
  // touch: tap a keyword chip, a chart bar or a skill to see its details
  const kw = (ev.target as Element).closest?.('[data-kw]') as HTMLElement | null;
  if (kw) return showTip('raw:' + kwTip(kw.dataset.kw as Keyword), ev.clientX, ev.clientY);
  const tt = (ev.target as Element).closest?.('[data-ttxt]') as HTMLElement | null;
  if (tt) return showTip('raw:' + tt.dataset.ttxt, ev.clientX, ev.clientY);
  const el = (ev.target as Element).closest?.('[data-tip]') as HTMLElement | null;
  // a shop card under a finger: no tooltip. A press there buys it, or (held) picks it up; the tooltip flashed over the
  // card for the 0.3 s before it lifted. Its details: the card's ⓘ, or a hold without moving
  if (el?.matches('.card.offer[data-tip^="s:"]') && ev.pointerType === 'touch') return hideTip();
  if (el && (view === 'shop' || /^[bk]:/.test(el.dataset.tip!)) && !(ev.target as Element).closest('button')) return showTip(el.dataset.tip!, ev.clientX, ev.clientY);
  hideTip();
}

/** true right after a long-press opened the sheet: the click that follows the finger lifting is swallowed */
let swallowClick = false;
const sheetTarget = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el?.closest || el.closest('button, a, input, [data-drag], .pchip, [data-kw]')) return null;
  return el.closest<HTMLElement>('[data-sheet]');
};

/** Detail sheet: long-press (touch / pen), right-click (mouse) or Enter / Space (keyboard) on a card or a row. */
function bindSheetGestures() {
  let timer = 0;
  let x0 = 0;
  let y0 = 0;
  const cancel = () => {
    clearTimeout(timer);
    timer = 0;
  };
  $panel.addEventListener('pointerdown', (ev) => {
    swallowClick = false; // a new gesture: an old long-press never got its click
    if (ev.pointerType === 'mouse') return;
    const t = sheetTarget(ev.target);
    // "hold to buy" on: holding a shop card buys it (bindHoldBuy); on a phone a finger's held card is picked up
    // (slotRow.ts, touch events only: a pen keeps this long-press for the details)
    if (!t) return;
    // a phone's skill list: no long-press (owner 2026-12-15): each row has its own ⓘ, and a held finger drags or scrolls
    if (t.matches('.skillrow') && phoneShop()) return;
    if (t.matches('.card.offer') && (holdToBuy() || ((phoneShop() || wideShop()) && ev.pointerType === 'touch' && pickableCard(ev.target as Element)))) return;
    x0 = ev.clientX;
    y0 = ev.clientY;
    cancel();
    timer = window.setTimeout(() => {
      timer = 0;
      swallowClick = true;
      navigator.vibrate?.(15);
      openSheet(t.dataset.sheet!);
    }, 450);
  });
  $panel.addEventListener('pointermove', (ev) => {
    if (timer && Math.hypot(ev.clientX - x0, ev.clientY - y0) > 10) cancel();
  });
  for (const e of ['pointerup', 'pointercancel', 'scroll'] as const) $panel.addEventListener(e, cancel, { capture: true });
  $panel.addEventListener('contextmenu', (ev) => {
    // a finger held on a shop card is buying it: no menu, no sheet
    if (holding) return ev.preventDefault();
    const t = sheetTarget(ev.target);
    if (!t) return;
    ev.preventDefault();
    if (t.matches('.skillrow') && phoneShop() && (ev as PointerEvent).pointerType !== 'mouse') return;
    if (!treeOpen) openSheet(t.dataset.sheet!);
  });
  // the hero pick's small-screen window: a press anywhere else closes it (and still does what it pressed)
  document.addEventListener('pointerdown', (ev) => {
    if (!pickPeek || view !== 'title') return;
    if ((ev.target as HTMLElement).closest?.('.pk-peek-box, .pk-peek')) return;
    pickPeekDom(null);
  }, { capture: true });
  $panel.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const t = ev.target as HTMLElement;
    if (t.matches?.('.pk-card')) {
      ev.preventDefault();
      pickFocusDom(t.dataset.i!);
      return;
    }
    if (!t.matches?.('.skillrow[data-sheet]')) return;
    ev.preventDefault();
    openSheet(t.dataset.sheet!);
  });
}

// ---------- shop: hold a card to buy it ----------
/** card actions bought by holding (the same buttons; keyboard Enter / Space still clicks them at once) */
const HOLD_ACTIONS = new Set(['buy', 'slot', 'wish', 'branchOpen']);
const HOLD_MS = 560;
/**
 * A bought card leaves the shelf, so another one is under the finger (or on the same number key) at once: for this
 * long after a buy the shelf takes no other buy, and a double tap never spends gold on the next card.
 */
const SHELF_SETTLE_MS = 350;
let shelfMovedAt = -Infinity;
const TAP_MS = 260;
/** the hold handler is clicking the card's button itself: let that one click through */
let holdPass = false;
let holding: { card: HTMLElement; timer: number; x: number; y: number; t0: number; done: boolean } | null = null;

/** "hold it" wiggle on a card (a plain click, or a card that can't be bought) */
function nudgeHold(card: HTMLElement | null) {
  if (!card) return;
  card.classList.remove('hold-nope');
  void card.offsetWidth;
  card.classList.add('hold-nope');
}

/**
 * Shop cards: press and hold until the price button fills (~0.56s) = buy (or open the branch picker for a two-branch
 * upgrade); a quick tap = the detail sheet; moving the finger / mouse = scroll or drag-to-buy instead (cancels).
 */
function bindHoldBuy() {
  const cancel = (keepTap = false) => {
    if (!holding) return;
    const h = holding;
    clearTimeout(h.timer);
    h.card.classList.remove('holding');
    holding = null;
    if (keepTap && !h.done && performance.now() - h.t0 < TAP_MS) {
      const key = h.card.dataset.sheet;
      if (key) {
        swallowClick = true; // the click after this tap is not a buy hint
        openSheet(key);
      }
    }
  };
  $panel.addEventListener('pointerdown', (ev) => {
    if (view !== 'shop' || ev.button !== 0 || !holdToBuy()) return; // default: one tap buys (onClick)
    const t = ev.target as HTMLElement;
    const card = t.closest<HTMLElement>('.shopv .shop .card.offer');
    if (!card || t.closest('.lock, button.info, .kw, .pchip, [data-codex], [data-kw], a, input')) return;
    const btn = card.querySelector<HTMLButtonElement>('button.buy');
    if (!btn || !HOLD_ACTIONS.has(btn.dataset.a ?? '')) return;
    cancel();
    if (btn.disabled) {
      // can't buy: say why (and a tap still opens the details)
      keeperSayNow(btn.textContent?.replace(/\s+/g, ' ').trim() || L('ซื้อไม่ได้ตอนนี้', 'Can’t buy that now'), 'sad');
      nudgeHold(card);
    }
    const h = { card, timer: 0, x: ev.clientX, y: ev.clientY, t0: performance.now(), done: false };
    holding = h;
    if (btn.disabled) return;
    card.style.setProperty('--hold-ms', `${HOLD_MS}ms`);
    card.classList.add('holding');
    h.timer = window.setTimeout(() => {
      if (holding !== h) return;
      h.done = true;
      card.classList.remove('holding');
      holding = null;
      navigator.vibrate?.(20);
      holdPass = true;
      try {
        btn.click(); // the normal buy / slot / wish / branch-picker path
      } finally {
        holdPass = false;
      }
      swallowClick = true; // and not again when the finger lifts
    }, HOLD_MS);
  });
  $panel.addEventListener('pointermove', (ev) => {
    if (holding && Math.hypot(ev.clientX - holding.x, ev.clientY - holding.y) > 10) cancel();
  });
  $panel.addEventListener('pointerup', () => cancel(true));
  for (const e of ['pointercancel', 'pointerleave'] as const) $panel.addEventListener(e, () => cancel());
  $panel.addEventListener('scroll', () => cancel(), { capture: true });
}

/**
 * The skills drawer peeks in from the right edge. Mouse: point at it and it slides out, move away and it slides
 * back (not while dragging a skill or a card). Any device: a press anywhere outside it puts it back.
 */
function bindDrawerPeek() {
  let closeT = 0;
  $panel.addEventListener('focusin', (ev) => {
    const el = (ev.target as HTMLElement).closest?.<HTMLElement>('.sv-drawer .drawer-body [data-a]');
    sheetFocus = el ? { a: el.dataset.a!, i: el.dataset.i } : (ev.target as HTMLElement).closest?.('.sv-drawer .drawer-body') ? sheetFocus : null;
  });
  const inDrawer = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('.shopv.shop2 .sv-drawer');
  $panel.addEventListener('pointerover', (ev) => {
    // not on a phone-shaped window: the drawer there is a full sheet that would cover the slot row being pointed at
    // only where the list still peeks in at the edge (a sideways phone, a portrait tablet); the phone and the wide shop
    // open it with their List button
    if (view !== 'shop' || ev.pointerType !== 'mouse' || !inDrawer(ev.target) || performance.now() < peekBlockedUntil || phoneShop() || wideShop()) return;
    clearTimeout(closeT);
    if (!drawerOpen && !dragging && !shopDragging) setDrawer(true);
  });
  $panel.addEventListener('pointerout', (ev) => {
    if (view !== 'shop' || ev.pointerType !== 'mouse' || !drawerOpen || phoneShop() || wideShop()) return; // a sheet stays until closed
    if (!inDrawer(ev.target) || inDrawer(ev.relatedTarget)) return;
    clearTimeout(closeT);
    // a short grace: the pointer may just cross the edge; never while a skill or card is being dragged
    closeT = window.setTimeout(() => {
      if (view === 'shop' && drawerOpen && !dragging && !shopDragging && !$panel.querySelector('.sv-drawer:hover')) setDrawer(false);
    }, 280);
  });
  // the whole screen outside the list (the page header above the shop too) closes it
  document.addEventListener('pointerdown', (ev) => {
    // a sheet (phone, wide shop): only its body counts as inside (the dimmed slot row under it is outside)
    const inside = wideShop() || phoneShop() ? !!(ev.target as HTMLElement | null)?.closest?.('.shopv.shop2 .sv-drawer .drawer-body') : inDrawer(ev.target);
    if (view !== 'shop' || !drawerOpen || inside) return;
    // windows, the day card and the Undo toast float above the sheet: a press on them is theirs
    if ((ev.target as HTMLElement).closest?.('.modal, .day-splash, .undo-toast')) return;
    setDrawer(false);
    // the wide shop's list is a sheet over a dimmed shop: the press that closes it does not also press what is under it
    if (wideShop()) {
      ev.preventDefault();
      ev.stopPropagation();
      const stop = (c: Event) => {
        c.stopPropagation();
        c.preventDefault();
      };
      window.addEventListener('click', stop, { capture: true, once: true });
      // its click comes right after the release (none after a cancel); nothing later is swallowed
      const pid = ev.pointerId;
      const done = (u: PointerEvent) => {
        if (u.pointerId !== pid) return;
        window.removeEventListener('pointerup', done);
        window.removeEventListener('pointercancel', done);
        setTimeout(() => window.removeEventListener('click', stop, { capture: true }), u.type === 'pointercancel' ? 0 : 50);
      };
      window.addEventListener('pointerup', done);
      window.addEventListener('pointercancel', done);
    }
  }, { capture: true });
}

/**
 * Shop keyboard shortcuts (desktop; shown as small key badges): 1-5 buy the card at that place on the shelf (counted
 * again after every buy, as the badges show; an upgrade with two branches opens the branch picker), R reroll, Space fight. Not while typing, with a window open, or with a modifier key.
 */
function shopKey(e: KeyboardEvent) {
  if (view !== 'shop' || !run || busy || e.repeat || typingOrModified(e)) return;
  const t = e.target as HTMLElement | null;
  if (t?.closest?.('.vol-panel, .fb-sheet')) return;
  const k = keyName(e); // the physical key: R is R on a Thai layout too
  if ($panel.querySelector('.modal, .concede-box') || treeOpen || branchOpen !== null) return;
  // the list open as a sheet (phone, wide shop): the shop behind it is dimmed, its keys wait
  if (drawerOpen && (wideShop() || phoneShop())) return;
  const press = (sel: string) => {
    const b = $panel.querySelector<HTMLButtonElement>(sel);
    if (!b || b.disabled) return false;
    holdPass = true; // a key press is never a "hold it" hint
    try {
      b.click();
    } finally {
      holdPass = false;
    }
    return true;
  };
  if (/^[1-5]$/.test(k)) {
    const card = $panel.querySelectorAll<HTMLElement>('.shopv .card.offer[data-tip^="s:"]')[Number(k) - 1];
    if (card && press(`.shopv .card.offer[data-tip="${card.dataset.tip}"] button.buy`)) e.preventDefault();
  } else if (k === 'r') {
    if (press('.shopv [data-a="reroll"]')) e.preventDefault();
  } else if (k === 'Space' && !t?.closest?.('button, a, summary, [role="button"], [tabindex]')) {
    e.preventDefault();
    press('.shopv [data-a="fight"]');
  }
}

/** open / close the shop's skills drawer without a re-render (the transition plays) */
function setDrawer(open: boolean, instant = false) {
  drawerOpen = open;
  const root = $panel.querySelector<HTMLElement>('.shopv.shop2');
  if (!root) return;
  // instant: a drag-to-buy needs the list in place right away (it measures the rows while you drag)
  root.classList.toggle('drawer-instant', instant);
  root.classList.toggle('drawer-open', open);
  const d = root.querySelector<HTMLElement>('.sv-drawer .drawer-body');
  if (d) d.inert = !open;
  root.querySelectorAll<HTMLElement>('[data-a="drawer"]').forEach((b) => b.setAttribute('aria-expanded', String(open)));
  sheetInert();
  // a sheet takes the focus while open and gives it back to its List button
  if (wideShop() || phoneShop()) (open ? root.querySelector<HTMLElement>('.drawer-x') : root.querySelector<HTMLElement>('.sr-more'))?.focus({ preventScroll: true });
  sfx(open ? 'pickup' : 'drop');
}
/** what sheetInert locked beside the phone's Fight bar (unlocked again on the next call) */
let fightLocked: HTMLElement[] = [];
/** the list open as a sheet (phone, wide shop): everything behind it is out of reach (Tab, Enter) until it closes */
function sheetInert() {
  const root = $panel.querySelector<HTMLElement>('.shopv.shop2');
  if (!root) return;
  const on = drawerOpen && (wideShop() || phoneShop());
  root.querySelectorAll<HTMLElement>(':scope > *:not(.stall-wrap), :scope > .stall-wrap > *:not(.sv-drawer), .sv-drawer > .slot-row').forEach((el) => {
    el.inert = on;
  });
  // a phone: the Fight bar stays above the sheet (its own layer, drawn over it), so it stays usable: a press on it
  // closes the list and fights. Left inert, a tap on it went through to the coin jar under it and did nothing
  // (it sits in a column that is locked whole: unlock the way down to it, and lock its neighbours instead)
  for (const el of fightLocked) el.inert = false;
  fightLocked = [];
  if (on && phoneShop())
    root.querySelectorAll<HTMLElement>('.sv-fight').forEach((bar) => {
      for (let el: HTMLElement = bar; el !== root && el.parentElement; el = el.parentElement) {
        if (!el.inert && el !== bar) continue;
        el.inert = false;
        if (el.parentElement === root) continue;
        for (const sib of el.parentElement.children)
          if (sib !== el && sib instanceof HTMLElement && !sib.inert) {
            sib.inert = true;
            fightLocked.push(sib);
          }
      }
    });
  // the page header (shown above the shop on tall screens) waits too
  const hdr = document.querySelector<HTMLElement>('body > header, #app > header');
  if (hdr) hdr.inert = on;
  // a redraw (a move or a sale in the list) replaced the focused button: back to the same one, else to Close
  const body = root.querySelector<HTMLElement>('.sv-drawer .drawer-body');
  if (on && body && !body.contains(document.activeElement) && sheetFocus) {
    const k = sheetFocus;
    const same = [...body.querySelectorAll<HTMLButtonElement>(`[data-a="${k.a}"]`)].find((b) => b.dataset.i === k.i && !b.disabled);
    (same ?? body.querySelector<HTMLElement>('.drawer-x'))?.focus({ preventScroll: true });
  }
}
/** the control last focused inside the open list sheet (sheetInert puts the focus back there after a redraw) */
let sheetFocus: { a: string; i: string | undefined } | null = null;

export function startUI(st: Stage) {
  IC.initItemCards(); // before the keys: Esc closes an open item card first
  initHotkeys($panel); // first: a key that acts on a marked button is not seen by the listeners below
  stage = st;
  // feedback sent from any screen says which run it is about (day, hero, wins): only while a run is open
  setFeedbackContext(() => (run && run.phase !== 'won' && run.phase !== 'dead' ? { runId: run.id, hero: run.hero, wins: run.wins, day: run.day, heroName: HEROES_BY_ID[run.hero]?.name } : {}));
  // the farm also carries the player's saved looks (Dressing Room): ask for it now, so a fight or a climb started
  // before the town is ever opened still draws the player's heroes in them (a look never creates a farm record)
  void FU.loadFarm(() => {
    farmTried = true;
    if (view === 'title') render(); // the hero offer may change once the owned heroes are known
    resumeReplay();
  });
  // header logo: back to the town from any screen (not while a fight is playing: its end would pull you back)
  const logo = document.querySelector<HTMLElement>('header .logo');
  const goHome = () => {
    if (view === 'fighting' || view === 'replay' || view === 'town') return;
    if (run && (run.phase === 'won' || run.phase === 'dead')) run = null;
    treeOpen = null;
    hideTip();
    view = 'town';
    render();
  };
  logo?.addEventListener('click', goHome);
  $panel.addEventListener('pointerover', onLcHover);
  $panel.addEventListener('focusin', onLcHover);
  logo?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      goHome();
    }
  });
  // tapping the selected arena (or its "Enter" bubble) on the town map = the "Enter the Arena" button
  st.town.onEnter = (id) => {
    if (view !== 'town' || id !== 'arena' || busy || !SL.mayOpen(id)) return;
    if (GT.guildTown()) selected = 'arena';
    view = arenaView();
    render();
  };
  st.town.onCollect = (id) => {
    if (view !== 'town' || !SL.mayOpen(id)) return;
    const fake = document.createElement('button');
    fake.dataset.i = id;
    void FU.farmAction('farmCollect', fake).then((msg) => {
      if (msg) toast = msg;
      sfx('reroll');
      render();
    });
  };
  st.town.onSelect = (id) => {
    if (!SL.mayOpen(id)) return;
    if (id === 'hall' && selected !== 'hall') vaultAsked = false; // fresh Seal tray each visit (offers expire)
    if (id === 'tower' && selected !== 'tower') towerAsked = vaultAsked = false; // fresh floors, climbs left and worn items
    if (id === 'market' && selected !== 'market') marketAsked = false; // fresh prices
    selected = id;
    if (view === 'town') render();
  };
  $panel.addEventListener('click', onClick);
  // the market's search, filters and price box (data-mkt): typing filters in place, a select renders again
  for (const type of ['input', 'change'] as const)
    $panel.addEventListener(type, (e) => {
      const t = e.target as HTMLInputElement | HTMLSelectElement;
      if (t.dataset?.mkt && MK.marketInput(t, type)) render();
    });
  // town: a drag on the map pans it and must not tap a building; HTML bubbles follow the map
  setPanHooks({ start: () => (st.town.input.enabled = false), end: () => (st.town.input.enabled = true) });
  const bubbles = () => view === 'town' && TH.placeBubbles($panel.querySelector('.tn-bubbles'), (id) => st.town.worldRect(id));
  onStagePlaced(bubbles);
  // the settings gear shows the site header (language, sound, help) over the town; any other tap folds it
  // (the header is outside #panel, so using its controls never reaches this listener; the guard says so explicitly)
  // the player came back to a tab left open (a new session, app/retention.ts): fresh town numbers, so the "Welcome back"
  // sheet can say what the town made meanwhile
  onNewSession(() => {
    if (view !== 'town' || !FU.farm) return;
    farmAsked = false;
    render();
  });
  $panel.addEventListener('click', (e) => {
    if ((e.target as Element).closest('header')) return;
    const g = (e.target as Element).closest('[data-a="townSettings"]');
    document.body.classList.toggle('hdr-open', !!g && !document.body.classList.contains('hdr-open'));
    g?.setAttribute('aria-expanded', String(document.body.classList.contains('hdr-open')));
  });
  // how long this player's run days take (daySize.ts): the clock runs on a run day's screens while the tab is visible
  // and the player is there (an input lately, or a fight playing)
  let lastInput = performance.now();
  for (const ev of ['pointerdown', 'keydown', 'wheel'] as const) window.addEventListener(ev, () => (lastInput = performance.now()), { passive: true, capture: true });
  setInterval(() => {
    const r = run;
    const fighting = !!r && view === 'fighting';
    const shopping = !!r && runActive() && (view === 'shop' || view === 'relic' || view === 'lastchance' || view === 'mark');
    const here = document.visibilityState === 'visible' && (fighting || performance.now() - lastInput < DS.IDLE_S * 1000);
    // a last chance or a mark to place comes before the next day's shop: its time belongs to that day (waitingDay)
    DS.tickDay(r && here && (fighting || shopping) ? { id: r.id, day: fighting ? lastDay : waitingDay(r) } : null);
  }, 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') DS.saveDayClock();
  });
  // farm countdowns ("full in 3h 20m") tick between visits
  setInterval(() => {
    if (view !== 'town') return;
    FU.tickFarm($panel);
    FU.tickWork($panel);
    // the Today and idle cards show the farm as fetched (the server decides what is ready): fetch again on every tick
    // (20 s) while heroes work, else once a minute, and as soon as a storage fills, while the tab is visible; redraw
    // only when no window is open (a window may hold typed input), else just the map
    const full = FU.nextFullIn();
    const every = full !== null ? 19_000 : 60_000;
    // a town that could not be fetched is asked for again once a minute (its cards also offer Retry)
    if (document.hidden || (!FU.farm && !FU.farmLoadFailed()) || (Date.now() - farmFetchedAt < every && !(full !== null && full <= 0))) return;
    farmFetchedAt = Date.now();
    // the farm and the Tower's climbs left (a day may have turned) both feed the Today card: redraw once both are in
    const redraw = () => {
      if (view !== 'town') return;
      if (stageView()?.moving) return void setTimeout(redraw, 300); // not under a finger: a redraw mid-drag is a stutter
      if (!selected && !restoreOpen) render();
      else stage.town.setFarm(FU.farm, FU.canUnlockAny() && !GT.guildTown());
    };
    void Promise.all([FU.loadFarm(), TU.loadTower(undefined, true)]).then(redraw);
  }, 20_000);
  // open windows close on Escape and Back in the layer stack (ui/layers.ts), before this listener; what is left
  // here are the shop's light things that are not windows
  const escapeShop = () => {
    if (view === 'shop' && $panel.querySelector('.day-splash')) closeSplash();
    else if (view === 'shop' && drawerOpen) setDrawer(false);
    else if (picked >= 0) {
      clearPick($panel);
      showHints($panel, run, -1);
    } else return false;
    return true;
  };
  window.addEventListener('keydown', (e) => {
    if (!(e.key === 'Escape' && escapeShop())) shopKey(e);
  });
  // the phone carousel ↔ the 3 x 2 pages when the window crosses the phone shape (rotating, resizing)
  if (typeof matchMedia === 'function')
    for (const q of [PHONE_Q, SHORT_Q, ROW_Q, WIDE_Q])
      matchMedia(q).addEventListener?.('change', () => {
        if (view === 'shop') render();
      });
  // the town: crossing upright / wide / short landscape changes which card shows by itself (a card the player picked
  // stays picked)
  if (typeof matchMedia === 'function')
    for (const q of [mq('wide'), SHORT_Q])
      matchMedia(q).addEventListener?.('change', () => {
        if (view === 'town' && !selected && !restoreOpen) render();
      });
  // the run-end screen puts what the run earned above its buttons on an upright screen (pages.ts runOverPage)
  if (typeof matchMedia === 'function')
    matchMedia(P.UPRIGHT_Q).addEventListener?.('change', () => {
      if (view === 'over') render();
    });
  onBuyMode(() => {
    if (view === 'shop') render();
  });
  $panel.addEventListener('pointerdown', onPointerDown);
  bindSheetGestures();
  bindHoldBuy();
  bindDrawerPeek();
  $panel.addEventListener('pointerover', onPreview);
  $panel.addEventListener('focusin', onPreview);
  initRowSwipe($panel, { on: () => view === 'shop' && phoneShop(), onStart: hideTip, onSell: (i, at) => sellSkill(i, at) });
  initDrag($panel, {
    onPreview: previewOrder,
    onDrop: dropSkill,
    onSell: (i, at) => sellSkill(i, at),
  });
  initShopDrag($panel, {
    run: () => (view === 'shop' ? run : null),
    why: (i) => (run && view === 'shop' ? offerWhy(run, i) : '-'),
    onStart: () => {
      hideTip();
      clearPick($panel);
      if (holding) {
        clearTimeout(holding.timer);
        holding.card.classList.remove('holding');
        holding = null;
      }
      // a wide shop drops the card on the skill row under the cards (shopdrag.ts); elsewhere the list opens for it
      if (!drawerOpen && !wideShop()) setDrawer(true, true);
      showHints($panel, run, -1);
      sfx('pickup');
    },
    onBuy: (i, pos) => dragBuy(i, pos),
  });
  // the row of round slots (phone and wide shop): drag to reorder / sell, drop a held card on a gap to buy it there
  initSlotRow($panel, {
    enabled: () => view === 'shop' && !!run && (phoneShop() || wideShop()) && !busy,
    // a phone: no card drag at all (owner 2026-12-15: swipe to choose, Buy to buy); the wide shop keeps it
    cardDrag: () => !holdToBuy() && !phoneShop(),
    run: () => (view === 'shop' ? run : null),
    why: (i) => (run && view === 'shop' ? offerWhy(run, i) : '-'),
    onReorder: (from, to) => dropSkill(from, to),
    onSell: (i, from) => sellSkill(i, from),
    onBuy: (i, pos) => dragBuy(i, pos),
    onDetails: (key) => openSheet(key),
    onRefuse: (text) => {
      toast = text;
      render();
    },
    onStart: () => {
      hideTip();
      clearPick($panel);
    },
  });
  bindChainResize($panel);
  window.addEventListener('pointermove', onHover);
  $panel.addEventListener('pointerleave', hideTip);
  // language switch: re-label the fighters, re-render the panel, and re-write the fight log in the new language
  onLang(() => {
    names = namesFn();
    scene?.setNames(names);
    if (!stage || !$panel.firstChild) return;
    render();
    if (view === 'fighting' || view === 'replay') logHist.slice(-80).forEach(writeLog);
  });
  window.addEventListener('keydown', overKey);
  run = chainOn() ? null : loadRun();
  if (chainOn()) void chainBoot();
  else settleOldRun();
  // Back: the town (and a replay opened from a link) is where Back leaves the page; any other screen is one step in.
  // `replay` is only ever set by the `?replay=` address below: the game's own replay buttons are links to that
  // address (a page load with its own history entry, so Back from it returns to the game); a re-watch has no `replay`
  initLayers({ screenDepth: () => (shownView === null || view === 'town' || (!duelOut && (view === 'replayDone' || (view === 'replay' && !!replay))) ? 0 : 1), onBack: backScreen });
  const rid = new URLSearchParams(location.search).get('replay');
  if (rid) {
    stage.show('combat');
    void openReplay(rid);
    return;
  }
  view = 'town';
  render();
}

// ---------- on-chain mode (opt-in: /play?chain=1; the server game is the default) ----------
/** UI actions with a random outcome → their chain code and argument */
const CHAIN_ROLL: Record<string, (n: number, arg: string) => [number, number]> = {
  reroll: () => [3, 0],
  wish: () => [6, 0],
  lc: (_n, arg) => [7, ['awaken', 'mark', 'supply'].indexOf(arg)],
  mark: (n) => [8, n >= 0 && run && n < run.skills.length ? n : -1],
  relicReroll: () => [12, 0],
};
/** take the chain's run state (the chain decides; the UI keeps its own log, rating and id) */
/** the replay id of a chain run's last fight (never a link: it exists only while the run lasts) */
const CHAIN_LAST = 'chain-last';
/**
 * Chain mode: watch the last fight of the run in progress again (owner decision 2026-12-04: last fight only, while
 * the run lasts). Read from the private Player (works after a reload), simulated again from its inputs.
 */
async function watchChainLast() {
  if (busy || !run) return;
  const f = await C.chainReadLastFight().catch(() => null);
  if (!f) {
    toast = L('ยังไม่มีไฟต์ให้ดูในรอบนี้', 'No fight to watch in this run yet');
    render();
    return;
  }
  const ghostName = f.ghost ? await C.chainGhostName().catch(() => null) : null;
  const opp = ghostName ?? `${f.ghost ? 'Ghost' : 'AI'} · ${HEROES_BY_ID[f.opp.hero]?.name ?? f.opp.hero}`;
  replay = { id: CHAIN_LAST, day: f.day, seed: f.seed, a: { name: youName(), build: { ...f.build, look: R.lookOf(run) } }, b: { name: opp, build: f.opp, ai: !f.ghost }, winner: f.won ? 0 : f.draw ? -1 : 1, v: SIM_VERSION, ...(f.event ? { event: f.event } : {}) };
  stage.show('combat');
  playReplay();
}
function adoptChain(bytes: Uint8Array) {
  const keep = run ? { id: run.id, log: run.log, rating: run.rating, mode: run.mode ?? chainChoiceMode, ...(run.shiny ? { shiny: true } : {}) } : { id: uid(), log: [], rating: 1000, mode: chainChoiceMode };
  run = Object.assign(C.runOf(bytes, keep.id), keep);
  saveRun();
}
/**
 * Chain mode: while a transaction is on its way (busy: a hero pick, a roll, a fight), the controls that send one are
 * disabled and show it is working, so a slow RPC does not invite more taps (each would be refused anyway). The next
 * render without busy drops it: the new HTML has no `disabled` / `aria-busy` there, so the patch removes them.
 */
function markChainWait() {
  if (!busy || !chainOn()) return;
  // built here, not at load: render can run before this part of the module has been evaluated
  const sends = ['start', ...Object.keys(CHAIN_ROLL)].map((x) => `[data-a="${x}"]`).join(',');
  for (const el of $panel.querySelectorAll<HTMLElement>(sends)) {
    el.setAttribute('aria-busy', 'true');
    if (el instanceof HTMLButtonElement) el.disabled = true;
    else el.setAttribute('aria-disabled', 'true');
  }
}
async function chainRollUi(code: number, a: number, what: string) {
  if (busy || !run) return;
  busy = true;
  render(); // the buttons show the wait at once
  const before = run;
  try {
    const r = await C.chainRoll(code, a, 0, L('กำลังสุ่มบน chain…', 'rolling on chain…'));
    adoptChain(r.run);
    if (what === 'reroll' || what === 'relicReroll') sfx('reroll');
    if (what === 'wish') toast = L('🌙 พรจันทร์บน chain แล้ว', '🌙 Moon Wish rolled on chain');
    view = phaseView(run!);
  } catch (e) {
    // the player left this wait ("Check again"): that already read the chain
    if (C.chainLeft(e)) return;
    run = before;
    toast = L('ทำบน chain ไม่ได้: ', 'Could not do it on chain: ') + (e as Error).message;
    // never sent (offline, no answer): the shop as it was, queued buys kept; else the chain says what holds
    if (C.chainNotSent(e)) toast += L(' (ยังไม่ได้ส่ง ไม่มีอะไรหาย)', ' (nothing was sent, nothing is lost)');
    else await chainResync();
  }
  busy = false;
  render();
}
/** the fight on chain: request + VRF callback; replay it with the TS sim; then take the chain's state */
async function chainFightUi(r: R.RunState, build: Build) {
  let f: Chain.ChainFight;
  try {
    f = await C.chainFight();
  } catch (err) {
    busy = false;
    // the player left this wait ("Check again"): that already read the chain (and shows a fight that landed)
    if (C.chainLeft(err)) return;
    toast = L('ส่งไฟต์ขึ้น chain ไม่ได้: ', 'Could not send the fight: ') + (err as Error).message;
    // never sent (offline, no answer): the shop stays as the player left it, queued buys included: FIGHT again sends
    // them. Sent but unknown: the chain says what holds (chainResync drops the queue)
    if (C.chainNotSent(err)) {
      toast += L(' (ยังไม่ได้ส่ง ไม่มีอะไรหาย)', ' (nothing was sent, nothing is lost)');
      render();
    } else await chainResync();
    return;
  }
  // a ghost: its player's name#TAG (public: the pool's seat owner and that wallet's name), read while the fight loads
  const ghostName = f.ghost ? await C.chainGhostName().catch(() => null) : null;
  // replay what the chain fought: its build of the day (the local one can be stale, e.g. another device acted)
  if (JSON.stringify(f.build.skills) !== JSON.stringify(build.skills)) console.warn('[chain] the chain fought with another build than shown here (state changed elsewhere): replaying the chain build');
  // the chain's build has no cosmetic look (never stored on chain): keep the run's, so the battle shows the same
  // hero art as the shop
  build = { ...f.build, look: R.lookOf(r) };
  lastBuild = build;
  // the run's Daily Event holds for both sides (the program fought under it: events.rs)
  const result = simulate(build, f.opp, f.seed, f.day, eventFightOpts(f.event, build, f.opp));
  if ((result.winner === 0) !== f.won) console.error('[chain] TS replay winner differs from the chain');
  const res: FightResponse = {
    seed: f.seed, day: f.day, result, won: f.won, rating: r.rating, ...(f.event ? { event: f.event } : {}),
    // a ghost shows its player's name#TAG (that player's name also gives its look: the same ghost looks the same)
    opponent: { name: ghostName ?? `${f.ghost ? 'Ghost' : 'AI'} · ${withLang('th', () => HEROES_BY_ID[f.opp.hero].name)}`, ai: !f.ghost, build: f.opp, rating: r.rating },
  };
  last = res;
  r.log.push({ day: r.day, won: f.won, opp: res.opponent.name, ai: !f.ghost, ...(f.draw && !f.won ? { draw: true } : {}) });
  adoptChain(f.run);
  // the run's last fight leaves it ENDED on chain: finish_run archives it (rewards, Hero Book, Seal offer)
  if (run && (run.phase === 'won' || run.phase === 'dead')) chainFinishUi();
  const oppInfo = res.opponent;
  namesFn = () => [youName(), oppLabel(oppInfo)];
  names = namesFn();
  seedNames = ['คุณ', oppInfo.name];
  noteFight(run!, res, build, lastDay);
  view = 'fighting';
  sfx('fight_start');
  render();
  playLast();
}
/** a request from before a reload still waits: block actions, show it, take the chain's state when it lands */
async function chainPendingUi() {
  busy = true;
  toast = L('รอผลการกระทำล่าสุดบน chain…', 'Waiting for your last action on chain…');
  render();
  try {
    adoptChain(await C.chainWaitPending());
    toast = L('ได้ผลจาก chain แล้ว', 'Your last action landed on chain');
  } catch (e) {
    toast = (e as Error).message;
  }
  busy = false;
  if (run && view !== 'town' && view !== 'title') view = phaseView(run);
  render();
}
/**
 * On load: reconnect silently if this browser logged in before. A new browser: the Knight demo and the story first
 * (features/demo, browser only), then the wallet choice (chainUi's gate). `kind`: the wallet the player picked.
 */
async function chainBoot(interactive = false, take = false, kind?: WalletKind) {
  if (!C) {
    try {
      const [chain, ui, board, onboard, wallets] = await Promise.all([import('../features/chain/chain'), import('../features/chain/chainUi'), import('../features/chain/boardChain'), import('../features/chain/onboardUi'), import('../features/chain/ownerWallet')]);
      C = chain;
      CU = ui;
      CB = board;
      OU = onboard;
      // a wallet with no popup of its own (the email wallet) is asked on the game's own screen; its login too
      chain.setOwnerConfirm(onboard.confirmOwner);
      wallets.setEmailLoginUi(onboard.emailLogin);
      R.setChainQueue(chain.chainQueue);
      setUndoQueue({ mark: chain.chainQueued, trim: chain.chainQueueTrim });
      ui.mountChainUi();
      ui.setChainHandlers({ login: (k) => void chainBoot(true, false, k), logout: () => chainLogout(), take: () => void chainBoot(true, true) });
      ui.setBusyQuiet(() => view === 'fighting');
      // the wait card's "Check again" (a call that never ended): the run and the town as the chain has them now
      ui.setBusyCheck(() => {
        busy = false;
        void chainResync();
        void FU.reloadFarm(() => { if (view === 'town') render(); });
      });
      // a collect's lucky-find roll landed after the town already showed the collect: the finds, then the town again
      C.onChainFound((ids) => {
        toast = ids.map((id) => {
          const x = FINDS.find((y) => y.id === id);
          return x ? L(`✨ ของหายาก! ${x.th} (โอกาส 1 ใน ${Math.round(1 / x.odds)})`, `✨ Lucky find! ${x.en} (1 in ${Math.round(1 / x.odds)})`) : id;
        }).join(' · ');
        void FU.loadFarm(() => { if (view === 'town') render(); });
        render();
      });
      // the wallet's name#TAG (chosen once at its first connect) is the player's name in this mode
      ui.setOnNamed((n) => { store(NAME_KEY, n); chainNamed = { owner: C.chainInfo()?.owner ?? '', name: n }; lbData = null; if (view === 'title' || view === 'profile') render(); });
      // the town actions shown at once have all landed: show the chain's town in place of the prediction
      C.onChainTownConfirmed(() => { void FU.reloadFarm(() => { if (view === 'town') render(); }); });
      // a town action shown at once was refused when it reached the chain: say so, show the chain's town again
      C.onChainSyncFail((msg) => {
        toast = L('เชนไม่รับการกระทำล่าสุดในเมือง: ', 'The chain refused your last town action: ') + FU.errText(new Error(msg));
        void FU.loadFarm(() => { if (view === 'town') render(); });
        render();
      });
      // Phantom disconnected the site: log out here too (the gate covers the game until a wallet connects again)
      // the wallet went away by itself: stop the game, keep this browser's session key (connecting again resumes)
      C.onWalletGone(() => { void chainLogout(true); });
    } catch (e) {
      chainConn = 'error';
      toast = L('\u0e42\u0e2b\u0e25\u0e14 chain \u0e44\u0e21\u0e48\u0e2a\u0e33\u0e40\u0e23\u0e47\u0e08 \u0e01\u0e23\u0e38\u0e13\u0e32\u0e42\u0e2b\u0e25\u0e14\u0e2b\u0e19\u0e49\u0e32\u0e43\u0e2b\u0e21\u0e48', 'Could not load chain mode. Please reload the page.');
      console.error('[chain] load', e);
      render();
      return;
    }
  }
  C.setOnTabLost(() => {
    chainConn = 'off';
    run = null;
    view = 'town';
    C.setChainStatus('othertab');
    toast = L('ย้ายไปเล่นในแท็บอื่นแล้ว', 'The game moved to another tab');
    render();
  });
  const q = new URLSearchParams(location.search);
  // back from Google's login (the email wallet): carry on with it
  if (!interactive && q.has('privy_oauth_code')) return chainBoot(true, false, 'privy');
  if (!interactive && !C.chainRemembered() && q.get('wallet') !== 'burner') {
    chainConn = 'off';
    C.setChainStatus('loggedout');
    // a new browser: the browser-only Knight demo and the story before the wallet (once; skippable). Existing players
    // land here only in a new browser: the demo's first screen has "I already play: connect my wallet".
    const demo = await import('../features/demo/demoUi');
    if (!demo.demoDone() && !q.has('replay'))
      await demo.runKnightDemo({
        enter: async () => {
          const back = view;
          view = 'demo';
          render();
          const t = await stage.needTower();
          leaveDemoTo = back;
          render();
          return t;
        },
        leave: () => {
          view = leaveDemoTo;
          render();
        },
      });
    track('onboard', { act: 'wallet' });
    render();
    return;
  }
  chainConn = 'connecting';
  try {
    const st = await C.chainConnect((msg) => { if (msg) { toast = msg; render(); } }, !interactive, take, { wallet: kind, onSetup: OU.onboardSetup });
    if (interactive) track('onboard', { act: 'ready', kind: C.chainInfo()?.walletKind ?? 'burner' });
    if (st.run) adoptChain(st.run);
    // a run that ended while the page was away (closed after the last fight): archive it now
    if (st.status === 3 && !st.pending) await C.chainFinish(playerName()).catch(() => { /* retried on the next connect */ });
    chainChoices = st.choices;
    chainPreview = st.preview;
    chainLook = st.lookSeed;
    chainChoiceMode = st.mode;
    chainChoiceRules = st.rules;
    chainConn = 'ready';
    // the town asked before the wallet was connected (that read failed): read it again from the chain
    farmAsked = false;
    toast = L('เชื่อมต่อ chain แล้ว', 'Connected to the chain');
    // a run that ended in an earlier season could not be archived (the wallet refused, the network failed): say so;
    // the next connect tries again
    const left = C.chainOldRunsLeft();
    if (left.length) toast = L(`ยังเก็บผลรอบที่จบแล้วของซีซัน ${left.join(', ')} ไม่ได้: จะลองใหม่ตอนเชื่อมต่อครั้งหน้า`, `Your finished run from season ${left.join(', ')} is not archived yet: it is tried again at your next connect`);
    if (st.pending) void chainPendingUi();
  } catch (e) {
    // the player stopped the onboarding, or no wallet was chosen yet: back to the wallet choice (no error)
    if (e instanceof C.SetupCancelled || e instanceof C.NoWalletChosen || /user rejected|login closed/i.test((e as Error).message ?? '')) {
      chainConn = 'off';
      C.setChainStatus('loggedout');
      render();
      return;
    }
    chainConn = e instanceof C.OtherTab || e instanceof C.NotLoggedIn ? 'off' : 'error';
    if (chainConn === 'error') C.setChainStatus('error', e instanceof C.NotEnoughSol ? (e as Error).message : friendlyChainError((e as Error).message));
    toast = e instanceof C.OtherTab
      ? L('กระเป๋านี้เล่นอยู่ในแท็บอื่น กดปุ่มมุมขวาบนเพื่อย้ายมาเล่นที่นี่', 'This wallet is playing in another tab: use the top-right button to play here')
      : e instanceof C.NotLoggedIn
        ? L('เชื่อมต่อกระเป๋า (ปุ่มมุมขวาบน) เพื่อเล่นบน chain', 'Connect a wallet (top right) to play on chain')
        : L('เชื่อมต่อ chain ไม่ได้: ', 'Chain connection failed: ') + friendlyChainError((e as Error).message);
  }
  render();
}
async function chainLogout(walletGone = false) {
  await C.chainLogout({ walletGone });
  chainConn = 'off';
  run = null;
  chainChoices = null;
  view = 'town';
  toast = walletGone ? L('wallet ตัดการเชื่อมต่อ: เข้าสู่ระบบอีกครั้งเพื่อเล่นต่อ', 'Wallet disconnected: log in again to carry on') : L('ออกจากระบบแล้ว', 'Logged out');
  render();
}
async function chainStart(hero: string) {
  if (busy || !chainChoices?.includes(hero)) return;
  busy = true;
  render(); // Start shows the wait at once
  try {
    const picked = await C.chainPickHero(chainChoices.indexOf(hero));
    chainChoices = null;
    chainPreview = null;
    run = null;
    adoptChain(picked.run);
    if (picked.shiny && run) {
      (run as { shiny?: boolean }).shiny = true;
      saveRun();
      toast = L(`✦ ${HEROES_BY_ID[hero].name} ของคุณเป็นร่างแสงจันทร์! (โอกาส 1 ใน 1024)`, `✦ Your ${HEROES_BY_ID[hero].name} is MOONLIT! (1 in 1024)`);
    }
    track('run_start', { hero, mode: 'chain' });
    heroVoice(hero, 'pick', true);
    // the run's own phase: a Sprint opens on its day-1 relic pick, a Classic run on the shop
    view = phaseView(run!);
  } catch (e) {
    toast = (e as Error).message;
  }
  busy = false;
  render();
}
/** after a failed transaction: reload the run from the chain (the chain wins; queued local actions are dropped) */
async function chainResync() {
  C.chainDropQueue();
  try {
    const st = await C.chainState();
    if (st?.run) adoptChain(st.run);
    else if (run && run.phase !== 'won' && run.phase !== 'dead') run = null;
    chainChoices = st?.choices ?? null;
    chainPreview = st?.preview ?? null;
    chainLook = st?.lookSeed ?? 0;
    chainChoiceMode = st?.mode ?? 'casual';
    chainChoiceRules = st?.rules ?? 'classic';
    if (st?.pending) {
      view = run ? phaseView(run) : 'title';
      void chainPendingUi();
      return;
    }
  } catch (e) {
    console.error('[chain] resync', e);
  }
  view = run ? phaseView(run) : 'title';
  render();
}

// ---------- hooks for the guided tutorial (src/web/features/tutorial/guide.ts) ----------

/** the next fight asks the server for the tutorial's training opponent (day 1 of a new run only; the server decides) */
let tutorialFight = false;
export const guideHooks = {
  view: (): string => view,
  run: (): Readonly<R.RunState> | null => run,
  runActive,
  /** result of the fight on screen (null before any fight) */
  lastWon: () => last?.won ?? null,
  /** chain mode: the wallet is connected and the game is playable (the guide waits for it, behind the wallet screen) */
  chainReady: () => !chainOn() || chainConn === 'ready',
  chainOn,
  /** the server's Guild town is on (known once the town has answered; no answer = the usual town) */
  guildTown: () => FU.loadFarm().then(() => GT.guildTown()),
  /** chain mode: the connected wallet (the story and the guide are remembered per wallet), null before the connect */
  chainWallet: (): string | null => (chainOn() && C ? (C.chainInfo()?.owner ?? null) : null),
  setTutorialFight(on: boolean) {
    tutorialFight = on;
  },
  /**
   * Go to the town with the arena selected and in view. `pick` (no run active only) chooses the seed of the coming
   * Casual run from the hero offer a seed gives this player (offerSeed calls it once that offer is known).
   */
  goTown(pick?: (offer: (seed: number) => string[]) => number) {
    if (view === 'fighting' || view === 'replay') return;
    if (pick && !runActive()) {
      seedPick = pick;
      nextSeed = null;
    }
    if (run && (run.phase === 'won' || run.phase === 'dead')) run = null;
    treeOpen = null;
    selected = null; // back to the map (the arena is on it; a window would cover it)
    view = 'town';
    render();
  },
  /** the guide is over: the next offer is an ordinary one again (an offer already on screen stays) */
  dropSeedPick() {
    seedPick = null;
  },
  town: () => stage.town,
  /**
   * Turn the shop to the page that holds shop card `i` (phones show 1 or 3 cards a page). Through the shop's own
   * pager, so the page stays over a re-render (a plain scroll is put back by the next one).
   */
  showOffer(i: number) {
    if (view !== 'shop') return;
    const card = $panel.querySelector<HTMLElement>(`.shop2 .stall .shop .card.offer[data-tip="s:${i}"]`);
    const k = Number(card?.closest<HTMLElement>('.shop-page')?.dataset.page ?? -1);
    if (k >= 0 && k !== shopPage) goShopPage(k);
  },
  /** open / close the shop's skills drawer (the tutorial keeps it out of the way of the card it points at) */
  drawer(open: boolean) {
    if (view === 'shop' && drawerOpen !== open) setDrawer(open);
  },
};
