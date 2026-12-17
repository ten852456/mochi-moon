// The DOM patch (src/web/ui/morph.ts) in Node, on a minimal DOM of what it uses: a key cap written in a screen's own
// HTML (the Reroll and Fight buttons) is matched and replaced like any node, so renders never stack caps on a button;
// a cap the page added (hotkeys.ts decorate, `data-deco`) stays where it is. Part of npm test.
import { morphChildren } from '../src/web/ui/morph';

class N {
  parentNode: El | null = null;
  constructor(public nodeType: number, public nodeValue: string | null = null) {}
  get nextSibling(): N | null {
    const p = this.parentNode;
    if (!p) return null;
    return p.childNodes[p.childNodes.indexOf(this) + 1] ?? null;
  }
  remove() {
    const p = this.parentNode;
    if (p) (p.childNodes.splice(p.childNodes.indexOf(this), 1), (this.parentNode = null));
  }
}
class El extends N {
  childNodes: N[] = [];
  attrs = new Map<string, string>();
  constructor(public tagName: string) {
    super(1);
  }
  get id() { return this.attrs.get('id') ?? ''; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get classList() { return { contains: (c: string) => (this.attrs.get('class') ?? '').split(' ').includes(c) }; }
  get attributes() {
    const list = [...this.attrs].map(([name, value]) => ({ name, value, localName: name, namespaceURI: null }));
    return Object.assign(list, { item: (i: number) => list[i] });
  }
  getAttribute(n: string) { return this.attrs.get(n) ?? null; }
  setAttribute(n: string, v: string) { this.attrs.set(n, v); }
  hasAttribute(n: string) { return this.attrs.has(n); }
  removeAttributeNode(a: { name: string }) { this.attrs.delete(a.name); }
  insertBefore(n: N, ref: N | null) {
    n.remove();
    n.parentNode = this;
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(n);
    else this.childNodes.splice(i, 0, n);
    return n;
  }
  append(...ns: N[]) { for (const n of ns) this.insertBefore(n, null); return this; }
  isEqualNode() { return false; }
}
const el = (tag: string, attrs: Record<string, string> = {}, ...kids: N[]) => {
  const e = new El(tag.toUpperCase());
  for (const [k, v] of Object.entries(attrs)) e.attrs.set(k, v);
  return e.append(...kids);
};
const text = (s: string) => new N(3, s);
(globalThis as { Node?: unknown }).Node = { ELEMENT_NODE: 1 };
(globalThis as { Element?: unknown }).Element = El;
(globalThis as { HTMLInputElement?: unknown }).HTMLInputElement = class {};

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
  if (!ok) fails++;
};
const caps = (b: El) => b.childNodes.filter((c) => c instanceof El && c.classList.contains('kb-hint')) as El[];

// the Reroll button as rerollHTML writes it: label, price, the R cap
const reroll = (price: string) => el('button', { class: 'reroll', 'data-a': 'reroll' }, text('🎲 Reroll '), el('b', {}, text(price)), el('kbd', { class: 'kb-hint', 'aria-hidden': 'true' }, text('R')));
const panel = el('div', {}, reroll('2'));
for (let i = 0; i < 25; i++) morphChildren(panel as never, el('div', {}, reroll(i % 2 ? '2' : 'FREE')) as never);
const btn = panel.childNodes[0] as El;
check('a cap in the screen HTML stays one cap after 25 renders (spam clicks)', caps(btn).length === 1, `caps ${caps(btn).length}`);
check('the button still shows its latest label', (btn.childNodes[1] as El).childNodes[0].nodeValue === 'FREE');

// the Reroll button without its cap (the phone bar): an inline cap that the new HTML drops goes away
morphChildren(panel as never, el('div', {}, el('button', { class: 'reroll', 'data-a': 'reroll' }, text('🎲 Reroll'))) as never);
check('an inline cap the new HTML no longer has is removed', caps(panel.childNodes[0] as El).length === 0);

// a cap the page added (hotkeys.ts decorate: data-deco) is kept through renders, and never doubled
const start = () => el('button', { class: 'primary pk-start', 'data-a': 'start', 'data-key': 'Enter' }, text('Start! ▶'));
const p2 = el('div', {}, start());
const s0 = p2.childNodes[0] as El;
s0.attrs.set('data-kb', '1');
s0.append(el('kbd', { class: 'kb-hint', 'data-deco': '1', 'aria-hidden': 'true' }, text('⏎')));
for (let i = 0; i < 10; i++) morphChildren(p2 as never, el('div', {}, start()) as never);
const s1 = p2.childNodes[0] as El;
check('a page-added cap stays (one) through renders', s1 === s0 && caps(s1).length === 1 && s1.hasAttribute('data-kb'), `caps ${caps(s1).length}`);

// a disabled / aria-busy mark set after a render (ui.ts markChainWait) is gone on the next render without it
s1.attrs.set('disabled', '');
s1.attrs.set('aria-busy', 'true');
morphChildren(p2 as never, el('div', {}, start()) as never);
check('the chain wait mark goes with the next render', !s1.hasAttribute('disabled') && !s1.hasAttribute('aria-busy'));

if (fails) {
  console.error(`morph: ${fails} check(s) failed`);
  process.exit(1);
}
console.log('morph: key caps never stack, page decorations stay, wait marks clear');
