/**
 * Where a dragged skill is sold on a phone held upright: a "drop to sell" pad that takes the place of Reroll and
 * Pick for me in the bottom bar while a skill is dragged (owner 2026-12-15: the coin jar beside the slots took their
 * room, and the list's jar covered its lowest rows). Elsewhere the coin jars stay (null here).
 */
export function sellDragOn(on: boolean, amount = '') {
  document.body.classList.toggle('sell-drag', on);
  const amt = document.querySelector<HTMLElement>('.shopv .sell-drop .sd-amt');
  if (amt) amt.textContent = on ? amount : '';
  if (!on) document.querySelector('.shopv .sell-drop')?.classList.remove('over');
}
/** the pad when it shows (call after sellDragOn(true)): null = use the coin jar */
export function sellPad(): HTMLElement | null {
  const pad = document.querySelector<HTMLElement>('.shopv .sell-drop');
  return pad?.getClientRects().length ? pad : null;
}
