// Settings: a 🎚 button in the header opens a small panel: one slider per audio channel, skill info, graphics,
// and a Send feedback button (the way to feedback on phones, from every screen that shows the header or its gear).
// Values are saved by audio.ts (localStorage) and applied immediately.
import { L } from '../../shared/i18n';
import { onLang } from '../i18n/lang';
import { getAudioSettings, setMuted, setVoiceTalk, setVolume, sfx, voice, voiceTalk, VOICE_TALKS, type Channel, type VoiceTalk } from '../art/audio';
import './sound.css';
import { isDetail, onInfoMode, setDetail, settingsRowHTML } from './infoMode';
import { bigTextRowHTML, isBigText, setBigText } from './textSize';
import { calmRowHTML, isCalm, setCalm } from './calm';
import { holdRowHTML, holdToBuy, setHoldToBuy } from '../features/shop/buyMode';
import { openFeedback } from '../app/feedback';
import { device, needsReload, onPerf, perfMode, perfTier, setPerfMode, type PerfMode, type Tier } from '../app/perf';
import { openLayer } from './layers';
import { chainOn } from '../features/chain/chainMode';

const TIER_NAME: Record<Tier, [string, string]> = { high: ['สูง', 'High'], medium: ['กลาง', 'Medium'], low: ['ต่ำ', 'Low'] };
const MODES: PerfMode[] = ['auto', 'high', 'medium', 'low'];

/** Graphics quality: auto / high / medium / low (perf.ts). */
/**
 * /play's switch between the two games, in the settings panel (the town's gear: the town has no site header, so the
 * header's 🔗 settings are out of reach there). The server game: a way to the on-chain game. The on-chain game: the
 * way back to the server game without a wallet (`?chain=0`, which this browser then remembers).
 */
function chainRowHTML() {
  if (typeof location === 'undefined' || !/^\/play(\/|$)/.test(location.pathname)) return '';
  const u = new URL(location.href);
  const on = chainOn();
  u.searchParams.set('chain', on ? '0' : '1');
  const href = u.toString().replace(/"/g, '&quot;');
  return on
    ? `<a class="vol-fb vol-chain vol-chain-off" data-sfx="none" href="${href}">↩ ${L('กลับไปเล่นแบบไม่ใช้กระเป๋า (เกมบนเซิร์ฟเวอร์)', 'Back to playing without a wallet (the server game)')}</a>`
    : `<a class="vol-fb vol-chain" data-sfx="none" href="${href}">⛓ ${L('เล่นบนเชน (กระเป๋า Phantom · Solana Devnet)', 'Play on chain (Phantom wallet, Solana Devnet)')}</a>`;
}

function perfRowHTML() {
  const m = perfMode();
  const t = perfTier();
  const name = (x: Tier) => L(...TIER_NAME[x]);
  const btn = (x: PerfMode) =>
    `<button type="button" data-sfx="none" data-perf="${x}" aria-pressed="${x === m}">${x === 'auto' ? L('อัตโนมัติ', 'Auto') : name(x)}</button>`;
  const kind = device.mobile ? L('มือถือ', 'phone / tablet') : L('คอมพิวเตอร์', 'computer');
  const note =
    m === 'auto'
      ? L(`ตรวจพบ${kind} ใช้ระดับ<b>${name(t)}</b> ถ้าเกมกระตุก จะลดระดับให้เอง`, `Detected a ${kind}: running <b>${name(t)}</b>. Drops a level by itself if the game stutters.`)
      : L(`ใช้ระดับ<b>${name(t)}</b> ตลอด`, `Always <b>${name(t)}</b>.`);
  const reload = needsReload()
    ? ` ${L('ความคมของฉากจะเปลี่ยนหลังโหลดใหม่', 'Sharpness changes after a reload')}<button type="button" class="perf-reload" data-sfx="none" data-reload>${L('โหลดใหม่', 'Reload')}</button>`
    : '';
  return `<div class="perf-set gfx-set"><div class="perf-set-h">${L('กราฟิก', 'Graphics')}</div>
    <div class="perf-opts" role="group" aria-label="${L('ระดับกราฟิก', 'Graphics quality')}">${MODES.map(btn).join('')}</div>
    <div class="perf-note">${note}${reload}</div></div>`;
}

const TALK_NAME: Record<VoiceTalk, [string, string]> = { all: ['ทุกครั้ง', 'Always'], some: ['บางครั้ง', 'Now and then'], key: ['ตอนสำคัญ', 'Big moments'] };
/** how often the announcer speaks (audio.ts VoiceTalk) */
function talkRowHTML() {
  const m = voiceTalk();
  return `<div class="perf-set talk-set"><div class="perf-set-h">🗣️ ${L('เสียงพากย์พูดบ่อยแค่ไหน', 'How often the voice speaks')}</div>
    <div class="perf-opts" role="group">${VOICE_TALKS.map((x) => `<button type="button" data-sfx="none" data-talk="${x}" aria-pressed="${x === m}">${L(...TALK_NAME[x])}</button>`).join('')}</div></div>`;
}

const ROWS: { ch: Channel; icon: string; th: string; en: string }[] = [
  { ch: 'master', icon: '🔊', th: 'เสียงทั้งหมด', en: 'Master' },
  { ch: 'music', icon: '🎵', th: 'เพลง', en: 'Music' },
  { ch: 'sfx', icon: '✨', th: 'เอฟเฟกต์', en: 'Effects' },
  { ch: 'voice', icon: '🗣️', th: 'เสียงพากย์', en: 'Voice' },
];

export function mountSoundPanel(onChange: () => void) {
  const header = document.querySelector('header');
  if (!header || header.querySelector('.vol-btn')) return;
  const btn = document.createElement('button');
  btn.className = 'vol-btn small ghost';
  btn.type = 'button';
  btn.dataset.sfx = 'none';
  btn.textContent = '🎚️';
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.setAttribute('aria-expanded', 'false');

  const panel = document.createElement('div');
  panel.className = 'vol-panel';
  panel.setAttribute('role', 'dialog');
  panel.hidden = true;

  const render = () => {
    const s = getAudioSettings();
    const label = L('ตั้งค่า', 'Settings');
    btn.title = label;
    btn.setAttribute('aria-label', label);
    panel.setAttribute('aria-label', label);
    panel.innerHTML = `
      <div class="vol-head"><b>${label}</b><button type="button" class="vol-x small ghost" data-sfx="none" aria-label="${L('ปิด', 'Close')}">✕</button></div>
      ${ROWS.map(
        (r) => `<label class="vol-row"><span class="vol-ico">${r.icon}</span><span class="vol-name">${L(r.th, r.en)}</span>
          <input type="range" min="0" max="100" step="5" value="${Math.round(s[r.ch] * 100)}" data-ch="${r.ch}">
          <span class="vol-val">${Math.round(s[r.ch] * 100)}</span></label>`,
      ).join('')}
      <label class="vol-mute"><input type="checkbox" ${s.muted ? 'checked' : ''}> ${L('ปิดเสียงทั้งหมด', 'Mute everything')}</label>
      ${talkRowHTML()}
      ${settingsRowHTML()}
      ${bigTextRowHTML()}
      ${calmRowHTML()}
      ${holdRowHTML()}
      ${perfRowHTML()}
      <button type="button" class="vol-fb" data-sfx="none" data-feedback>💬 ${L('ส่งความเห็น / แจ้งปัญหา', 'Send feedback / report a problem')}</button>
      ${chainRowHTML()}`;
  };

  panel.addEventListener('input', (ev) => {
    const t = ev.target as HTMLInputElement;
    if (t.type === 'range' && t.dataset.ch) {
      setVolume(t.dataset.ch as Channel, Number(t.value) / 100);
      const val = t.parentElement?.querySelector('.vol-val');
      if (val) val.textContent = t.value;
      if (getAudioSettings().muted && Number(t.value) > 0) {
        setMuted(false);
        const cb = panel.querySelector<HTMLInputElement>('.vol-mute input');
        if (cb) cb.checked = false;
      }
      onChange();
    }
  });
  // preview the level when a slider is released
  panel.addEventListener('change', (ev) => {
    const t = ev.target as HTMLInputElement;
    if (t.type === 'checkbox' && t.dataset.bigtext !== undefined) {
      if (t.checked !== isBigText()) setBigText(t.checked);
      return;
    }
    if (t.type === 'checkbox' && t.dataset.calm !== undefined) {
      if (t.checked !== isCalm()) setCalm(t.checked);
      return;
    }
    if (t.type === 'checkbox' && t.dataset.holdbuy !== undefined) {
      if (t.checked !== holdToBuy()) setHoldToBuy(t.checked);
      return;
    }
    if (t.type === 'checkbox' && t.dataset.info !== undefined) {
      if (t.checked !== isDetail()) setDetail(t.checked);
      return;
    }
    if (t.type === 'checkbox') {
      setMuted(t.checked);
      onChange();
      return;
    }
    if (t.dataset.ch === 'voice') voice('fight', true);
    else if (t.dataset.ch === 'sfx' || t.dataset.ch === 'master') sfx('click', { force: true });
  });
  panel.addEventListener('click', (ev) => {
    const el = ev.target as HTMLElement;
    if (el.closest('.vol-x')) close();
    // feedback from any screen (phones have no room for the header button next to the others)
    if (el.closest('[data-feedback]')) {
      close();
      openFeedback();
      return;
    }
    const pb = el.closest<HTMLElement>('[data-perf]');
    if (pb) {
      setPerfMode(pb.dataset.perf as PerfMode);
      sfx('click', { force: true });
    }
    if (el.closest('[data-reload]')) location.reload();
    const tb = el.closest<HTMLElement>('[data-talk]');
    if (tb) {
      setVoiceTalk(tb.dataset.talk as VoiceTalk);
      panel.querySelector('.talk-set')!.outerHTML = talkRowHTML();
      voice('fight', true);
    }
  });

  const open = () => {
    render();
    panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    // a light panel: Escape and Back close it and the focus returns to the gear, Tab is free to leave
    done = openLayer(panel, close, { modal: false, focus: panel.querySelector<HTMLInputElement>('input[type=range]') ?? undefined });
  };
  let done: (() => void) | null = null;
  const close = () => {
    panel.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    done?.();
    done = null;
  };
  btn.addEventListener('click', () => (panel.hidden ? open() : close()));
  document.addEventListener('pointerdown', (ev) => {
    if (panel.hidden) return;
    const t = ev.target as Node;
    if (!panel.contains(t) && !btn.contains(t)) close();
  });
  onLang(() => {
    btn.title = L('ตั้งค่า', 'Settings');
    if (!panel.hidden) render();
  });
  // re-draw the graphics row when the tier changes (a click here, or the auto watchdog)
  onPerf(() => {
    // the graphics row only: the voice row shares the .perf-set look and comes first in the panel
    const row = panel.querySelector('.gfx-set');
    if (row) row.outerHTML = perfRowHTML();
  });
  onInfoMode(() => {
    const cb = panel.querySelector<HTMLInputElement>('input[data-info]');
    if (cb) cb.checked = isDetail();
  });
  render();

  const mute = header.querySelector('.mute-btn');
  if (mute) mute.after(btn);
  else header.appendChild(btn);
  document.body.appendChild(panel);
  /** let the mute button refresh the checkbox */
  return { refresh: () => !panel.hidden && render() };
}
