/**
 * The phone's build row (design board Shop-ux, frame 3): the skills as round slots in one row under the shop, with
 * thin gaps between them and the coin jar at the end. It shows on a phone held upright and in the wide shop (PC,
 * tablet), where a mouse drags a skill the same way and shop cards drop on it through shopdrag.ts. Touch:
 * - drag a skill sideways in the row to reorder it; while dragging, the labels above the row say which chains form
 *   (+ green) and break (− red) and a one-line firing timeline moves with the order
 * - drag a skill onto the coin jar to sell it
 * - the wide shop (touch): drag a shop card up or down and drop it on the row to buy it into that spot (an upgrade
 *   card: anywhere on the row). A phone has no card drag (owner 2026-12-15: swipe to choose, Buy to buy, ⓘ details)
 * - tap a skill = its details
 * The row itself never scrolls (touch-action: none), so a skill drag starts on the first move. Plain DOM over the HTML ui.ts renders; every
 * change goes back through the hooks (the same buy / sell / move code as everywhere else, undo included).
 */
import { sellDragOn, sellPad } from './sellPad';
import { L } from '../../../shared/i18n';
import { SKILLS, nodeOf } from '../../../sim/skills';
import { priceOf, sellPrice, slotsOf, upgradeOf, type RunState } from '../../../sim/run';
import type { SkillInstance } from '../../../sim/types';
import { skillIcon } from '../../art/assets';
import { esc } from '../../ui/html';
import { chainDiffHTML } from './chains';
import { COIN } from './hud';
import { miniTimelineHTML } from './timeline';

export interface SlotRowHooks {
  /** the row is live (shop on screen, phone layout) */
  enabled(): boolean;
  /** shop cards can be picked up (not with "hold to buy" on: holding a card buys it there) */
  cardDrag(): boolean;
  run(): RunState | null;
  /** why shop offer i can't be bought now ('' = it can) */
  why(i: number): string;
  onReorder(from: number, to: number): void;
  onSell(i: number, from: DOMRect | null): void;
  /** drop a card: pos = list position for a new skill, null for an upgrade */
  onBuy(i: number, pos: number | null, from: DOMRect | null): void;
  /** a tap on a skill / a hold without moving on a card: the detail sheet ("g:i" / "s:i") */
  onDetails(key: string): void;
  /** a card can't be dropped there (slots full …): say why */
  onRefuse(text: string): void;
  /** a drag started (ui.ts hides tooltips) */
  onStart(): void;
}

const MOVE_PX = 8;
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The row: gaps and slots, empty slots, the coin jar, the "list" button, and the (hidden) drag readout above. */
export function slotRowHTML(r: RunState) {
  const n = r.skills.length;
  const slots = slotsOf(r);
  const gap = (p: number) => `<i class="sr-gap" data-pos="${p}" aria-hidden="true"></i>`;
  const parts: string[] = [];
  r.skills.forEach((k, i) => {
    parts.push(gap(i));
    parts.push(
      `<button type="button" class="sr-slot line-${SKILLS[k.id].line}" data-si="${i}" data-sfx="none" aria-label="${esc(
        L(`${nodeOf(k).name} ช่องที่ ${i + 1} (แตะดูรายละเอียด ลากเพื่อย้ายหรือขาย)`, `${nodeOf(k).name}, slot ${i + 1} (tap for details, drag to move or sell)`),
      )}"><img src="${skillIcon(k.id)}" alt="" draggable="false"></button>`,
    );
  });
  parts.push(gap(n));
  for (let k = n; k < slots; k++) parts.push(`<i class="sr-empty" data-pos="${n}" aria-hidden="true"></i>`);
  return `<div class="slot-row" aria-label="${esc(L('skill ของคุณ', 'Your skills'))}">
    <div class="sr-live" aria-live="polite"><div class="sr-chains"></div><div class="sr-tl"></div></div>
    <div class="sr-head"><span><span class="sr-ht">${L('skill ของคุณ ', 'Your skills ')}</span><b class="sr-n">${n}/${slots}</b><span class="sr-hint">${L(' · ลากเพื่อเรียง', ' · drag to reorder')}</span></span>
      <button type="button" class="sr-more" data-a="drawer" aria-expanded="false" aria-controls="sv-drawer">${L('รายการ ▴', 'List ▴')}</button></div>
    <div class="sr-body">
      <div class="sr-slots">${parts.join('')}</div>
      <div class="sr-jar" aria-label="${esc(L('โถขาย: ลาก skill มาวางเพื่อขาย', 'Sell jar: drag a skill here to sell it'))}"><i class="coin-ico" aria-hidden="true"></i><b class="sr-jar-amt">${L('ขาย', 'Sell')}</b></div>
    </div>
  </div>`;
}

type Drag =
  | { kind: 'skill'; i: number; el: HTMLElement; x0: number; y0: number; on: boolean; to: number; sell: boolean; selling: boolean; step: number; centres: number[]; jar?: HTMLElement | null; jb?: DOMRect | null }
  | { kind: 'card'; i: number; card: HTMLElement; x0: number; y0: number; on: boolean; timer: number; float: HTMLElement | null; pos: number; over: boolean; moved: boolean; geo?: CardGeo };

/** The shop card a touch on `t` picks up after the hold: the phone's carousel or the wide shop's cards (null = none:
 * not a card, or its lock / chips / codex). */
export function pickableCard(t: Element) {
  const card = t.closest<HTMLElement>('.shopv .carousel .card.offer[data-tip^="s:"], .shopv.shop-wide .stall .card.offer[data-tip^="s:"]');
  // anywhere on the card, its chips and text too (they took up most of it); only its own buttons keep the press. A
  // quick tap on a chip still explains the chip (the hold is what picks the card up)
  return card && !t.closest('button, [data-codex]') ? card : null;
}

let drag: Drag | null = null;
/** the drag readouts already worked out (cleared when the drag ends) */
const previews = new Map<string, { key: string; ch: string; tl: string }>();
/** the held card's targets, measured once when it is lifted */
interface CardGeo {
  row: DOMRect;
  above: number;
  below: number;
  centres: number[];
  fw: number;
  fh: number;
}
/** run f when the page has a quiet moment (soon, in any case) */
function whenFree(f: () => void) {
  const w = window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void };
  if (w.requestIdleCallback) w.requestIdleCallback(f, { timeout: 300 });
  else setTimeout(f, 30);
}

/** true while a skill or a card is being dragged on the row */
export const rowDragging = () => !!drag?.on;

export function initSlotRow(root: HTMLElement, hooks: SlotRowHooks) {
  const row = () => root.querySelector<HTMLElement>('.slot-row');
  /** the wide shop: the stall is right above the row, so drop targets keep to the row and the jar themselves */
  const wide = () => !!row()?.closest('.shop-wide');
  /** a release at (x, y) on the row (a reorder there counts; off it nothing moves) */
  const onRow = (x: number, y: number) => {
    const rb = row()?.getBoundingClientRect();
    return !!rb && x >= rb.left && x <= rb.right && y >= rb.top - 10 && y <= rb.bottom + 10;
  };
  const touchPt = (e: TouchEvent) => e.changedTouches[0];

  root.addEventListener(
    'touchstart',
    (e) => {
      if (drag || e.touches.length !== 1 || !hooks.enabled()) return;
      const t = e.target as HTMLElement;
      const p = e.touches[0];
      const slot = t.closest<HTMLElement>('.slot-row .sr-slot');
      if (slot) {
        drag = { kind: 'skill', i: Number(slot.dataset.si), el: slot, x0: p.clientX, y0: p.clientY, on: false, to: Number(slot.dataset.si), sell: false, selling: false, step: 0, centres: [] };
        return;
      }
      const card = pickableCard(t);
      if (!card || !hooks.cardDrag()) return;
      const i = Number(card.dataset.tip!.slice(2));
      const d: Drag = { kind: 'card', i, card, x0: p.clientX, y0: p.clientY, on: false, timer: 0, float: null, pos: -1, over: false, moved: false };
      // no hold (owner 2026-12-15): the card follows the finger as soon as it moves up or down (touchmove)
      drag = d;
    },
    { passive: true },
  );

  root.addEventListener(
    'touchmove',
    (e) => {
      const d = drag;
      if (!d) return;
      const p = touchPt(e);
      const far = Math.hypot(p.clientX - d.x0, p.clientY - d.y0) > MOVE_PX;
      if (d.kind === 'card') {
        // the first real move decides: up or down = the card comes with the finger, at once; sideways = the carousel's
        // swipe to the next card (the browser's own scroll: the cards only pan sideways, shop3.css)
        if (!d.on) {
          if (!far) return;
          const dx = Math.abs(p.clientX - d.x0);
          const dy = Math.abs(p.clientY - d.y0);
          if (dx > dy) return cancel();
          liftCard(d);
          if (!d.on) return;
        }
        d.moved = d.moved || far;
        moveCard(d, p.clientX, p.clientY);
        return;
      }
      if (!d.on) {
        if (!far) return;
        startSkill(d);
      }
      moveSkill(d, p.clientX, p.clientY);
    },
    // passive: a blocking touchmove here (on the whole shop) made every swipe of the card carousel wait for this
    // script before it could scroll: a delay on a phone. Nothing here needs to stop a scroll: the row is
    // touch-action: none, and the wide shop's cards pan only sideways (shop3.css), so a card held up or down never
    // scrolls anything
    { passive: true },
  );

  const end = (e: TouchEvent) => {
    const d = drag;
    if (!d) return;
    const cancelled = e.type === 'touchcancel';
    if (d.kind === 'card') {
      clearTimeout(d.timer);
      if (!d.on) {
        drag = null; // a plain tap: the click goes to what was tapped (only the card's buttons do anything on a phone)
        return;
      }
      if (e.cancelable) e.preventDefault(); // no click after a pick-up
      if (!cancelled && d.moved) moveCard(d, touchPt(e).clientX, touchPt(e).clientY); // the target where the finger left
      const from = d.card.getBoundingClientRect();
      const { i, pos, over, moved } = d;
      cleanup();
      if (cancelled) return;
      if (!moved) return;
      dropCard(i, over, pos, from);
      return;
    }
    if (!d.on) {
      drag = null;
      if (cancelled) return;
      if (e.cancelable) e.preventDefault();
      hooks.onDetails(`g:${d.i}`);
      return;
    }
    if (e.cancelable) e.preventDefault();
    const p = touchPt(e);
    if (!cancelled) moveSkill(d, p.clientX, p.clientY); // the target where the finger left
    const { i, to, sell } = d;
    const from = d.el.getBoundingClientRect();
    // the wide shop: a reorder needs the finger on the row when it lifts (the phone's row has open space round it)
    const off = wide() && !sell && !onRow(p.clientX, p.clientY);
    cleanup();
    if (cancelled || off) return;
    if (sell) hooks.onSell(i, from);
    else if (to !== i) hooks.onReorder(i, to);
  };
  root.addEventListener('touchend', end, { passive: false });
  root.addEventListener('touchcancel', end, { passive: false });

  // a mouse or pen (the wide shop): drag a skill to reorder it or onto the jar to sell it; a click without moving
  // is the details (ui.ts onClick). Shop cards are dragged onto the row by shopdrag.ts.
  root.addEventListener('pointerdown', (e) => {
    if (drag || e.pointerType === 'touch' || e.button !== 0 || !hooks.enabled()) return;
    const slot = (e.target as HTMLElement).closest<HTMLElement>('.slot-row .sr-slot');
    if (!slot) return;
    e.preventDefault(); // no text selection, no native drag
    const si = Number(slot.dataset.si);
    const d: Extract<Drag, { kind: 'skill' }> = { kind: 'skill', i: si, el: slot, x0: e.clientX, y0: e.clientY, on: false, to: si, sell: false, selling: false, step: 0, centres: [] };
    drag = d;
    const pid = e.pointerId;
    const move = (m: PointerEvent) => {
      if (m.pointerId !== pid || drag !== d) return;
      if (!d.on) {
        if (Math.hypot(m.clientX - d.x0, m.clientY - d.y0) <= MOVE_PX) return;
        startSkill(d);
      }
      moveSkill(d, m.clientX, m.clientY);
    };
    const up = (u: PointerEvent) => {
      if (u.pointerId !== pid) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (drag !== d) return;
      if (!d.on) {
        drag = null; // a plain click: ui.ts opens the details
        return;
      }
      // the click that follows a drag is not a details click
      const stop = (c: Event) => {
        c.stopPropagation();
        c.preventDefault();
      };
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 50);
      if (u.type !== 'pointercancel') moveSkill(d, u.clientX, u.clientY); // the target where it was let go
      const { i, to, sell } = d;
      const from = d.el.getBoundingClientRect();
      // a reorder needs the drop on the row (let go over the stall or the hero: nothing changes); the jar is its own target
      const here = onRow(u.clientX, u.clientY);
      cleanup();
      if (u.type === 'pointercancel' || (!sell && !here)) return;
      if (sell) hooks.onSell(i, from);
      else if (to !== i) hooks.onReorder(i, to);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });

  // ---- a skill ----
  function startSkill(d: Extract<Drag, { kind: 'skill' }>) {
    const r = row();
    if (!r) return cancel();
    d.on = true;
    const slots = [...r.querySelectorAll<HTMLElement>('.sr-slot')];
    d.centres = slots.map((s) => {
      const b = s.getBoundingClientRect();
      return b.left + b.width / 2;
    });
    d.step = d.centres.length > 1 ? d.centres[1] - d.centres[0] : 50;
    r.classList.add('sr-dragging');
    d.el.classList.add('lifted');
    hooks.onStart();
    const amt = r.querySelector<HTMLElement>('.sr-jar-amt');
    const k = hooks.run()?.skills[d.i];
    if (amt && k) amt.textContent = `+${sellPrice(k)}`;
    // where it sells, measured once (a phone: the pad in the bottom bar; else the jar at the row's end)
    sellDragOn(true, k ? `+${sellPrice(k)}` : '');
    d.jar = sellPad() ?? r.querySelector<HTMLElement>('.sr-jar');
    d.jb = d.jar?.getBoundingClientRect() ?? null;
    navigator.vibrate?.(10);
    live(order(d.i, d.i), d.i);
  }
  function moveSkill(d: Extract<Drag, { kind: 'skill' }>, x: number, y: number) {
    const r = row();
    if (!r) return;
    d.el.style.transform = `translate(${x - d.x0}px, ${y - d.y0}px) scale(1.15)`;
    const jb = d.jb;
    const up = wide() ? 4 : 24; // the wide shop's stall starts just above the jar
    d.sell = !!jb && jb.width > 0 && x >= jb.left - 10 && x <= jb.right + 10 && y >= jb.top - up && y <= jb.bottom + 24;
    if (d.sell !== d.selling) d.jar?.classList.toggle('over', d.sell);
    let to = 0;
    d.centres.forEach((c, k) => {
      if (k !== d.i && c < x) to++;
    });
    if (d.sell !== d.selling) {
      d.selling = d.sell;
      // over the jar: the readout shows the build without it
      if (d.sell) {
        const sk = hooks.run()?.skills ?? [];
        live(sk.filter((_, k) => k !== d.i), -1);
      } else live(order(d.i, d.to), d.to);
    }
    if (d.sell) to = d.i;
    // the others slide over to show the spot
    r.querySelectorAll<HTMLElement>('.sr-slot').forEach((s, k) => {
      if (k === d.i) return;
      const shift = d.i < to && k > d.i && k <= to ? -d.step : d.i > to && k >= to && k < d.i ? d.step : 0;
      s.style.transform = shift ? `translateX(${shift}px)` : '';
    });
    if (to !== d.to) {
      d.to = to;
      if (!d.sell) live(order(d.i, to), to);
    }
  }
  /** the list order with skill `from` moved to `to` */
  function order(from: number, to: number) {
    const sk = hooks.run()?.skills ?? [];
    const o = sk.map((_, k) => k).filter((k) => k !== from);
    o.splice(to, 0, from);
    return o.map((k) => sk[k]);
  }

  // ---- a shop card ----
  function liftCard(d: Extract<Drag, { kind: 'card' }>) {
    if (drag !== d) return;
    const r = hooks.run();
    const o = r?.shop[d.i];
    if (!r || !o) return cancel();
    d.on = true;
    hooks.onStart();
    navigator.vibrate?.(15);
    const up = upgradeOf(r, o);
    const f = document.createElement('div');
    f.className = `drag-card sr-float${up ? ' up' : ''}`;
    f.setAttribute('aria-hidden', 'true');
    f.innerHTML = `<img src="${skillIcon(o.id)}" alt="" draggable="false"><span class="dc-t"><b>${esc(nodeOf({ id: o.id, v: o.v }).name)}</b><small>${
      up ? L('▲ ปล่อยบนแถว skill เพื่ออัปเกรด', '▲ Drop on your skills to upgrade') : L('ปล่อยในช่องว่างของแถว', 'Drop in a gap in your row')
    }</small></span><span class="dc-price">${COIN}${priceOf(o)}</span>`;
    document.body.appendChild(f);
    d.float = f;
    d.card.classList.add('drag-src');
    row()?.classList.add('sr-target');
    if (up) row()?.querySelector(`.sr-slot[data-si="${r.skills.indexOf(up)}"]`)?.classList.add('up-target');
    d.geo = measure();
    warm(d);
    moveCard(d, d.x0, d.y0);
  }
  function moveCard(d: Extract<Drag, { kind: 'card' }>, x: number, y: number) {
    const r = hooks.run();
    const o = r?.shop[d.i];
    const el = row();
    if (!r || !o || !el) return;
    // above the finger, so the gap it would land in stays in sight
    // just above the finger (and small), so the gap it would land in stays in sight
    if (d.float) d.float.style.transform = `translate3d(${x - 26}px, ${y - 74}px, 0)`;
    const g = d.geo ?? (d.geo = measure());
    // aimed with what you see: the card's centre (drawn above the finger) picks the spot. It counts over the whole skill
    // panel, down to the Fight bar, and so does the finger itself (it used to be the finger alone: with the card on the
    // slots the finger was below the panel, and the drop missed)
    const cx = x - 26 + g.fw / 2;
    const cy = y - 74 + g.fh / 2;
    const inZone = (px: number, py: number) => px >= g.row.left && px <= g.row.right && py >= g.row.top - g.above && py <= g.below;
    d.over = inZone(cx, cy) || inZone(x, y);
    d.float?.classList.toggle('over', d.over);
    const up = upgradeOf(r, o);
    if (up) {
      if (d.pos !== (d.over ? 0 : -1)) {
        d.pos = d.over ? 0 : -1;
        // the build as it will be after the upgrade (the card's branch, or its star)
        const at = r.skills.indexOf(up);
        const next = r.skills.map((k, j) => (j === at ? (o.star ? { ...k, star: o.star } : { ...k, v: o.v }) : k));
        live(d.over ? next : null, at);
      }
      return;
    }
    let pos = -1;
    if (d.over) {
      pos = 0;
      for (const c of g.centres) if (c < cx) pos++;
    }
    if (pos === d.pos) return;
    // a tick for every spot it snaps to (the gap opens there)
    if (pos >= 0) navigator.vibrate?.(8);
    d.pos = pos;
    el.querySelectorAll<HTMLElement>('.sr-gap').forEach((g) => g.classList.toggle('on', Number(g.dataset.pos) === pos));
    const gapOn = el.querySelector<HTMLElement>('.sr-gap.on');
    if (gapOn) gapOn.style.setProperty('--ghost', `url("${skillIcon(o.id)}")`);
    if (pos < 0) return live(null, -1);
    const k: SkillInstance = { id: o.id, v: '', bonus: (o.bonus ?? []).map((b) => ({ ...b })) };
    const next = [...r.skills];
    next.splice(pos, 0, k);
    live(next, pos);
  }
  function dropCard(i: number, over: boolean, pos: number, from: DOMRect) {
    const r = hooks.run();
    const o = r?.shop[i];
    if (!r || !o || !over) return;
    const why = hooks.why(i);
    if (why) return hooks.onRefuse(why);
    // the card lets go on this frame; the buy (and the shop's redraw, the slow part) on the next
    const at = upgradeOf(r, o) ? null : Math.max(0, pos);
    requestAnimationFrame(() => setTimeout(() => hooks.onBuy(i, at, from), 0));
  }

  /** the readout above the row: chains vs the current build, and the firing timeline of `next` (null = hide) */
  function live(next: SkillInstance[] | null, hot: number) {
    const el = row();
    const r = hooks.run();
    if (!el || !r) return;
    el.classList.toggle('sr-live-on', !!next);
    const ch = el.querySelector<HTMLElement>('.sr-chains');
    const tl = el.querySelector<HTMLElement>('.sr-tl');
    if (!next) {
      for (const x of [ch, tl]) {
        if (!x) continue;
        x.innerHTML = '';
        delete x.dataset.k;
      }
      return;
    }
    const v = preview(r, next, hot);
    if (ch && ch.dataset.k !== v.key) {
      ch.innerHTML = v.ch;
      ch.dataset.k = v.key;
    }
    if (tl && tl.dataset.k !== v.key) {
      tl.innerHTML = v.tl;
      tl.dataset.k = v.key;
    }
  }
  /** the readout for a build: worked out once per drag (the timeline runs the real fight engine: 100+ ms on a phone) */
  function preview(r: RunState, next: SkillInstance[], hot: number) {
    const key = `${hot}|${next.map((k) => `${k.id}:${k.v}:${k.star ?? 0}`).join(',')}`;
    let v = previews.get(key);
    if (!v) {
      v = { key, ch: chainDiffHTML(r.skills, next), tl: miniTimelineHTML(next.slice(0, slotsOf(r)), r.hero, hot) };
      previews.set(key, v);
    }
    return v;
  }
  /** the held card's every spot, one per quiet moment while the ring fills and the card travels to the row */
  function warm(d: Extract<Drag, { kind: 'card' }>) {
    const r = hooks.run();
    const o = r?.shop[d.i];
    if (!r || !o || upgradeOf(r, o)) return;
    const k: SkillInstance = { id: o.id, v: '', bonus: (o.bonus ?? []).map((b) => ({ ...b })) };
    let pos = 0;
    const step = () => {
      if (drag !== d || pos > r.skills.length) return;
      const next = [...r.skills];
      next.splice(pos, 0, k);
      preview(r, next, pos);
      pos++;
      whenFree(step);
    };
    whenFree(step);
  }
  /** where things are, measured when the card is lifted (nothing on the shop moves while it is held) */
  function measure(): CardGeo {
    const el = row();
    const rb = el?.getBoundingClientRect() ?? new DOMRect();
    const wide = !!el?.closest('.shop-wide');
    const bar = document.querySelector<HTMLElement>('.sv-fight')?.getBoundingClientRect();
    const fb = drag?.kind === 'card' ? drag.float?.getBoundingClientRect() : undefined;
    return {
      row: rb,
      // a phone: a little above the panel, and down to the Fight bar; the wide shop: the row itself (the stall is right above)
      above: wide ? 0 : 30,
      below: wide ? rb.bottom + 10 : Math.max(rb.bottom + 10, bar && bar.top > rb.bottom ? bar.top : rb.bottom + 40),
      centres: [...(el?.querySelectorAll<HTMLElement>('.sr-slot') ?? [])].map((s) => {
        const b = s.getBoundingClientRect();
        return b.left + b.width / 2;
      }),
      fw: fb?.width || 88,
      fh: fb?.height || 44,
    };
  }

  function cancel() {
    cleanup();
  }
  function cleanup() {
    const d = drag;
    drag = null;
    previews.clear();
    if (!d) return;
    if (d.kind === 'skill') {
      d.jar?.classList.remove('over');
      sellDragOn(false);
    }
    const el = row();
    if (d.kind === 'card') {
      clearTimeout(d.timer);
      d.card.classList.remove('drag-src');
      const f = d.float;
      if (f) {
        if (reduced()) f.remove();
        else {
          f.classList.add('drop');
          setTimeout(() => f.remove(), 180);
        }
      }
    } else {
      d.el.classList.remove('lifted');
      d.el.style.transform = '';
    }
    if (!el) return;
    el.classList.remove('sr-dragging', 'sr-target', 'sr-live-on');
    el.querySelectorAll<HTMLElement>('.sr-slot').forEach((s) => {
      s.style.transform = '';
      s.classList.remove('up-target');
    });
    el.querySelectorAll('.sr-gap.on').forEach((g) => g.classList.remove('on'));
    el.querySelector('.sr-jar')?.classList.remove('over');
    const amt = el.querySelector<HTMLElement>('.sr-jar-amt');
    if (amt) amt.textContent = L('ขาย', 'Sell');
    live(null, -1);
  }
}
