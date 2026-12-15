/**
 * The screen sizes the UI changes at: one table for the CSS and the scripts.
 *
 * CSS writes a token in a media query: `@media (--upright) and (--w-xl) { … }`. vite.config.ts expands each token
 * to the query below when it builds the CSS (an unknown token stops the build), so a size is typed only here.
 * Scripts use the same strings: `matchMedia(mq('upright', 'w-xl'))`.
 *
 * The game is a screen, not a page: its shape (upright or wide) and its height decide most layouts, the width
 * decides how much fits across. So there are three scales and a few input kinds:
 *
 * - shape: `upright` (a phone held up, a portrait tablet; a square window counts as upright) and `wide` (the rest).
 * - height: h-xs ≤ 430 (a phone on its side with its browser bars), h-sm ≤ 500 (any phone on its side: the "short"
 *   layouts), h-md ≤ 700 (a short upright phone, a browser bar showing), h-lg ≤ 800 (a laptop, a tablet on its side).
 * - width: w-xs ≤ 359 (320 px phones), w-sm ≤ 389 (360-375 px), w-md ≤ 429 (390-414 px; 430 px phones are past
 *   it), w-ml ≤ 440 (every phone held up, the 430 px Pro Max too: the header's phone rules), w-lg ≤ 560 (a narrow panel), w-xl ≤ 640 (every phone held up), w-2xl ≤ 760, w-3xl ≤ 900 (a tablet held
 *   up), w-4xl ≤ 1180 (a small laptop). The `above-` tokens are their exact opposites.
 * - input: `touch` (a finger: 44 px tap areas), `mouse` (hover and a fine pointer: key hints, hover cards),
 *   `reduced-motion`.
 *
 * Tokens hold no commas, so they combine with `and` freely; a list of alternatives is written in the CSS
 * (`@media (--upright), (--h-lg)`).
 */
export const MEDIA = {
  upright: '(max-aspect-ratio: 1/1)',
  wide: '(min-aspect-ratio: 1001/1000)',
  slim: '(max-aspect-ratio: 3/4)',

  'h-xs': '(max-height: 430px)',
  'h-sm': '(max-height: 500px)',
  'h-md': '(max-height: 700px)',
  'h-lg': '(max-height: 800px)',
  'h-above-sm': '(min-height: 501px)',
  'h-above-lg': '(min-height: 801px)',

  'w-xs': '(max-width: 359px)',
  'w-sm': '(max-width: 389px)',
  'w-md': '(max-width: 429px)',
  'w-ml': '(max-width: 440px)',
  'w-lg': '(max-width: 560px)',
  'w-xl': '(max-width: 640px)',
  'w-2xl': '(max-width: 760px)',
  'w-3xl': '(max-width: 900px)',
  'w-4xl': '(max-width: 1180px)',
  'w-above-xs': '(min-width: 360px)',
  'w-above-lg': '(min-width: 561px)',
  'w-above-xl': '(min-width: 641px)',
  'w-above-3xl': '(min-width: 901px)',
  'w-above-4xl': '(min-width: 1500px)',

  touch: '(pointer: coarse)',
  mouse: '(hover: hover) and (pointer: fine)',
  'reduced-motion': '(prefers-reduced-motion: reduce)',
} as const;
export type MediaToken = keyof typeof MEDIA;

/** The layouts the scripts and the CSS both switch on (the CSS spells them with the same tokens). */
export const LAYOUT = {
  /** a phone held upright: one column, the shop's card carousel */
  phoneUp: ['upright', 'w-xl'],
  /** a phone on its side: one-row bars, a page of the shop is one row of 3 cards */
  phoneSide: ['wide', 'h-sm'],
  /** a wide screen under 800 px tall (a laptop, a tablet on its side): the shop shows one row of 3 cards too */
  wideMid: ['wide', 'h-above-sm', 'h-lg'],
  /** a wide screen past a sideways phone and over 900 px across (PC, tablet): the wide shop, the side cards */
  desk: ['wide', 'h-above-sm', 'w-above-3xl'],
} as const satisfies Record<string, readonly MediaToken[]>;

/** The media query for tokens joined by `and`. */
export const mq = (...t: readonly MediaToken[]) => t.map((k) => MEDIA[k]).join(' and ');
/** Does the screen match these tokens now (false outside a browser). */
export const matches = (...t: readonly MediaToken[]) => typeof matchMedia === 'function' && matchMedia(mq(...t)).matches;

/** Expand the `(--token)` names in a CSS media query (vite.config.ts); an unknown name throws. */
export function expandMedia(params: string, where = ''): string {
  return params.replace(/\(--([a-z0-9-]+)\)/g, (_, k: string) => {
    const q = (MEDIA as Record<string, string>)[k];
    if (!q) throw new Error(`unknown media token (--${k})${where ? ` in ${where}` : ''}; add it to src/web/app/breakpoints.ts`);
    return q;
  });
}
