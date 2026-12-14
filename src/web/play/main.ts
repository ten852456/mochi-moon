import '../app/errors'; // first: script errors are reported from here on (admin → Errors)
import Phaser from 'phaser';
import { CombatScene, H, W, sceneReady } from '../features/fight/combatScene';
import { TownScene, townReady } from '../features/town/townScene';
import { TowerScene, towerReady } from '../features/tower/towerScene';
import { initTutorial } from '../features/tutorial/tutorial';
import { initGuide, openHelp } from '../features/tutorial/guide';
import { startUI, type Stage } from '../app/ui';
import { ZOOM } from '../app/view';
import { initLang, mountLangSwitch, onLang } from '../i18n/lang';
import { getLang, L } from '../../shared/i18n';
import { getAudioSettings, initAudio, music, setLang as setVoiceLang, toggleMuted } from '../art/audio';
import '../styles/style.css';
import '../styles/chain.css';
import '../styles/layout.css';
import '../styles/shopux.css';
import { initLayout, setGameRefresh } from '../app/layout';
import { mountSoundPanel } from '../ui/soundPanel';
import { initInfoMode } from '../ui/infoMode';
import { icon, initIcons } from '../ui/icons';
import '../styles/theme.css'; // the Mochi Moon look: loaded last so it wins
import '../styles/reward.css';
import '../styles/runend.css'; // end of run: after theme.css so it wins
import '../styles/depth.css'; // relics, stars, marks, branch picker, build card, codex
import '../styles/pages.css'; // profile name card, leaderboard
import '../styles/rank.css'; // Moon Points: emblems, name card, titles, badges, rank-up
import '../styles/arenaux.css'; // arena UX pass: decluttered shop and fight in simple mode, detail sheet, coach marks
import '../styles/pickux.css'; // card hero select over the arena: radar, platform, Start
import '../styles/shop2.css'; // one-screen shop: the bunny's stall, hold to buy, skills drawer, day splash
import '../styles/shop3.css'; // tap to buy + undo, day card, key hints, the phone shop (carousel, run path)
import '../features/shop/daySize.css'; // day-sized runs: the size lines, Pick for me, Leave for now (after shop3.css)
import '../styles/keys.css'; // keyboard play: where the key caps sit on each screen
import '../styles/farm.css'; // idle town: resources, landmarks, eggs, monument (after the UX sheets: the town bar wins)
import '../styles/modemoon.css'; // hero select: the mode moon, each mode's sky, the zoom into the moon
import '../styles/tower.css'; // Magic Tower panel (after farm.css)
import '../styles/gear.css'; // Tower equipment (after tower.css)
import '../styles/items.css'; // item icons, rows and the explain card (after tower.css and the fight HUD)
import '../styles/market.css'; // Moon Market screen (after items.css: its rows build on .it-row)
import '../styles/phone.css'; // phones and tablets: cut, covered or out-of-reach fixes (after the screen sheets)
import { initCodex } from '../ui/codex';
import { mountFeedback } from '../app/feedback';
import { chainOn } from '../features/chain/chainMode';
import { mountVersion, notesOnStart } from '../app/releaseNotes';
import { deviceKind, track } from '../app/track';
import { initRetention } from '../app/retention';
import { playerId } from '../features/records/meta';
import { initDepthArt } from '../art/depthArt';
import { attachPerf, bootProfile, loopLimit, perf, whenIdle } from '../app/perf';
import '../styles/perf.css'; // graphics tiers: after every other sheet so it wins
import { attachTextProbe } from '../app/textProbe';

initIcons();

initLang();
initLayout();
// voice lines follow the game language (English UI → English announcer)
setVoiceLang(getLang());
onLang((l) => setVoiceLang(l));
initAudio({ uiSounds: true }); // sound starts after the first tap/click (autoplay rules)
music('town');

/** Sound on/off button in the header, after the language switch (never on top of it). */
function mountMute() {
  const header = document.querySelector('header');
  if (!header || header.querySelector('.mute-btn')) return;
  const mute = document.createElement('button');
  mute.className = 'mute-btn small ghost';
  mute.type = 'button';
  mute.dataset.sfx = 'none';
  const paint = () => {
    const off = getAudioSettings().muted;
    mute.innerHTML = icon(off ? 'mute' : 'speaker');
    const label = off ? L('เปิดเสียง', 'Sound on') : L('ปิดเสียง', 'Sound off');
    mute.setAttribute('aria-label', label);
    mute.title = label;
    mute.setAttribute('aria-pressed', String(off));
  };
  let panel: { refresh: () => unknown } | undefined;
  mute.addEventListener('click', () => {
    toggleMuted();
    paint();
    panel?.refresh();
  });
  onLang(paint);
  paint();
  header.appendChild(mute);
  panel = mountSoundPanel(paint); // 🎚 volume sliders next to the mute button
}

async function boot() {
  // Make sure the Thai font is ready before Phaser draws canvas text.
  try {
    await Promise.race([document.fonts.load('20px Kanit'), new Promise((r) => setTimeout(r, 1500))]);
  } catch {
    /* fall back to system font */
  }
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'stage',
    width: W * ZOOM,
    height: H * ZOOM,
    backgroundColor: '#231c48',
    antialias: true,
    fps: { limit: loopLimit(bootProfile) }, // graphics tier (perf.ts): low caps at 30 fps
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.NO_CENTER }, // #stage always has the game's aspect (layout.ts)
    scene: [TownScene], // the arena and the Tower are added below, when they are needed; the UI keeps one awake
  });
  attachTextProbe(game);
  attachPerf(game); // frame cap follows the tier; auto mode drops a tier if the frame rate stays low
  // re-read #stage's size first: refresh() alone would scale to the stale parent size
  const refresh = () => {
    game.scale.getParentBounds();
    game.scale.refresh();
  };
  const town = await townReady;
  let shown: 'town' | 'combat' | 'tower' = 'town';
  setGameRefresh(refresh, (f) => {
    // the fight's canvas has its slot's shape, one canvas pixel per device pixel (DPR cap 2) within the tier's pixel
    // budget; every other screen keeps the 640×300 world at ZOOM
    const k = f ? Math.min(2, window.devicePixelRatio || 1, Math.sqrt(perf().fightPx / (f.w * f.h))) : 0;
    const [w, h] = f ? [Math.round(f.w * k), Math.round(f.h * k)] : [W * ZOOM, H * ZOOM];
    if (game.scale.width !== w || game.scale.height !== h) {
      game.scale.getParentBounds();
      game.scale.setGameSize(w, h);
    }
    stage.combat?.setView(f ? { ...f, k } : null);
  });
  const stage: Stage = {
    town,
    combat: null,
    tower: null,
    needCombat() {
      if (!game.scene.getScene('combat')) game.scene.add('combat', CombatScene, true);
      return sceneReady.then((s) => {
        if (stage.combat) return s;
        stage.combat = s;
        if (shown !== 'combat') game.scene.sleep('combat');
        return s;
      });
    },
    needTower(finish = true) {
      if (!game.scene.getScene('tower')) game.scene.add('tower', TowerScene, true, { lazy: true });
      return towerReady.then((s) => {
        if (!stage.tower) {
          stage.tower = s;
          if (shown !== 'tower') game.scene.sleep('tower');
        }
        if (finish) s.finishBuild();
        else s.buildIdle();
        return s;
      });
    },
    show(key) {
      shown = key;
      for (const other of ['town', 'combat', 'tower'] as const)
        if (other !== key && game.scene.getScene(other) && !game.scene.isSleeping(other)) game.scene.sleep(other);
      if (game.scene.isSleeping(key)) game.scene.wake(key);
    },
  };
  startUI(stage);
  // the arena is the next screen most players open: built once the town is up and the page has nothing else to do
  whenIdle(() => void stage.needCombat());
  initTutorial({ onHelp: openHelp });
  initCodex(); // 📖 คู่มือ in the header + every [data-codex] link
  initDepthArt(); // painted depth frames (border-image variables)
  initGuide();
  mountLangSwitch();
  initInfoMode(); // simple / detailed skill info: ⓘ in the header, Alt to peek
  mountMute();
  mountFeedback(); // 💬 in the header (wide screens) + the announcement banner
  // 🔗 on-chain settings (network, program, season, wallet, what is on chain): chain mode only, loaded lazily so the
  // wallet code stays out of the play bundle
  if (chainOn()) void import('../features/chain/chainSettings').then((m) => m.mountChainSettings());
  mountVersion(); // v0.0.x chip (release notes) + a banner when a newer version is deployed
  notesOnStart(); // "What's new" once after an update
  playerId(); // make sure the anonymous player id exists, so the open is counted per player
  track('game_open', { lang: getLang(), device: deviceKind() });
  initRetention(); // session count, quit point, Today taps (anonymous: app/retention.ts)
  paintTagline();
  onLang(() => {
    town.refreshLabels();
    paintTagline();
  });
}

/** The small line next to the logo in the header. */
function paintTagline() {
  const small = document.querySelector('header small');
  if (small) small.textContent = L('ศึกโมจิใต้แสงจันทร์ · prototype', 'Mochi battles under the moon · prototype');
}

// Text is rasterised at ZOOM x so it stays sharp on the zoomed cameras (set in the style, so it is drawn once, not
// first at 1x).
type TextFactory = { text: (...a: unknown[]) => Phaser.GameObjects.Text };
const factory = Phaser.GameObjects.GameObjectFactory.prototype as unknown as TextFactory;
const addText = factory.text;
// Phaser measures text height with "|MÉqs", which cuts off Thai marks above and below the line (the ้ in แพ้):
// measure with tall Thai marks too.
const TEST = '|MÉqsแพ้ชนะปุ่มฎฐิ์ืู';
// Phaser measures every new text's font by drawing it and reading the pixels back, the slowest part of making a text
// on a phone (a fight's intro makes a dozen): the same font measures the same, so keep what it found per font (once
// the font itself is loaded, so a fallback font's numbers are never kept)
const METRICS = new Map<string, unknown>();
factory.text = function (this: unknown, ...a: unknown[]) {
  const style: Record<string, unknown> = { testString: TEST, resolution: ZOOM, ...((a[3] ?? {}) as Record<string, unknown>) };
  const key = style.metrics ? '' : JSON.stringify([style.font, style.fontFamily, style.fontSize, style.fontStyle, style.testString]);
  const known = key ? METRICS.get(key) : undefined;
  a[3] = known ? { ...style, metrics: known } : style;
  const t = addText.apply(this, a);
  const st = t.style as unknown as { _font: string; metrics: object };
  if (key && !known && document.fonts?.check?.(st._font)) METRICS.set(key, { ...st.metrics });
  return t;
};

// A size, stroke or font change re-measures the font the same way (TextStyle.update(true)): the fight's standing texts
// change size twice a fight (into the fight's shot and out). Same cache, same rule: a font is the same font.
type StyleInternals = { _font: string; metrics: object; testString: string; fontStyle: string; fontSize: string; fontFamily: string; parent: { updateText(): unknown } };
const styleProto = Phaser.GameObjects.TextStyle.prototype as unknown as { update(this: StyleInternals, recalc: boolean): unknown };
const styleUpdate = styleProto.update;
styleProto.update = function (this: StyleInternals, recalc: boolean) {
  if (!recalc) return styleUpdate.call(this, false);
  this._font = [this.fontStyle, this.fontSize, this.fontFamily].join(' ').trim();
  const key = `${this._font}|${this.testString}`;
  const known = METRICS.get(key);
  if (known) {
    this.metrics = { ...(known as object) };
    return this.parent.updateText();
  }
  const out = styleUpdate.call(this, true);
  if (document.fonts?.check?.(this._font)) METRICS.set(key, { ...this.metrics });
  return out;
};

void boot();
