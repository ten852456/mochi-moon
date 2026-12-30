/**
 * Patch a live element to match new HTML, keeping the nodes that did not change (a keyed DOM update instead of
 * `innerHTML =`). Rebuilding a whole screen makes the browser parse, style, lay out and shape the text of every node
 * again (the shop: ~1,300 nodes, 170-200 ms a tap on a 4x slower phone); a patch only touches what changed, and the
 * browser keeps the layout and the shaped text of the rest.
 *
 * Matching: children in order, an element matches an old one with the same tag, id and first class (a few old nodes
 * may be skipped to find it: a toast added at the top does not shift everything below). Attributes are set only when
 * they differ. Things the page adds to a screen after it is drawn are left where they are ("decorations": key caps
 * added by hotkeys.ts, the "more below" tab, a chain's sparks); `data-kb` (key caps added) is kept.
 *
 * The caller keeps behaviour the same as a fresh render: listeners are delegated on #panel, and code that binds
 * to an element after a render must not bind twice (see `once`).
 */

/** classes of the decorations (checked by class, not with matches(): this runs for every node of a screen) */
const DECORATION = ['stage-ride', 'kb-hint', 'more-below', 'cg-fade', 'cg-spark', 'hud-float'];
const KEEP_ATTRS = new Set(['data-kb']);
const LOOKAHEAD = 6;

/**
 * A key cap is a decoration only when the page added it (hotkeys.ts decorate marks it `data-deco`): a cap written in
 * a screen's own HTML (the Reroll and Fight buttons' kbd) is an ordinary node. Treated as a decoration, the old one
 * was never matched nor removed, so every render added one more cap to the button.
 */
const isDecoration = (n: Node) => {
  if (n.nodeType !== 1) return false;
  const e = n as Element;
  if (e.classList.contains('kb-hint')) return e.hasAttribute('data-deco');
  return DECORATION.some((c) => e.classList.contains(c));
};

function keyOf(n: Node): string {
  if (!(n instanceof Element)) return `#${n.nodeType}`;
  const cls = n.getAttribute('class');
  return `${n.tagName}|${n.id}|${cls ? cls.split(' ', 1)[0] : ''}`;
}

function patchAttrs(from: Element, to: Element) {
  const toAttrs = to.attributes;
  for (let i = 0; i < toAttrs.length; i++) {
    const a = toAttrs[i];
    if (a.namespaceURI) {
      if (from.getAttributeNS(a.namespaceURI, a.localName) !== a.value) from.setAttributeNS(a.namespaceURI, a.name, a.value);
    } else if (from.getAttribute(a.name) !== a.value) from.setAttribute(a.name, a.value);
  }
  const fromAttrs = from.attributes;
  for (let i = fromAttrs.length - 1; i >= 0; i--) {
    const a = fromAttrs[i];
    if (KEEP_ATTRS.has(a.name)) continue;
    if (a.namespaceURI ? !to.hasAttributeNS(a.namespaceURI, a.localName) : !to.hasAttribute(a.name)) from.removeAttributeNode(a);
  }
  // form state that lives in properties, not attributes
  if (from instanceof HTMLInputElement && to instanceof HTMLInputElement) {
    if (from.value !== to.value) from.value = to.value;
    if (from.checked !== to.checked) from.checked = to.checked;
  }
}

/** Make `from`'s children match `to`'s (`to` is consumed: its nodes may move into `from`). */
export function morphChildren(from: Element | DocumentFragment, to: Element | DocumentFragment) {
  let cur: ChildNode | null = from.firstChild;
  let next = to.firstChild;
  while (next) {
    const after = next.nextSibling;
    // skip decorations the page added after the last render
    while (cur && isDecoration(cur)) cur = cur.nextSibling;
    const key = keyOf(next);
    let match: ChildNode | null = null;
    for (let c = cur, k = 0; c && k <= LOOKAHEAD; c = c.nextSibling) {
      if (isDecoration(c)) continue;
      if (keyOf(c) === key) {
        match = c;
        break;
      }
      k++;
    }
    if (!match) {
      from.insertBefore(next, cur);
    } else {
      // old nodes skipped over to reach the match are gone from the new screen
      while (cur && cur !== match) {
        const gone: ChildNode = cur;
        cur = cur.nextSibling;
        if (!isDecoration(gone)) gone.remove();
      }
      if (match.nodeType === Node.ELEMENT_NODE) {
        const m = match as Element;
        const n = next as Element;
        patchAttrs(m, n);
        // <template> and <canvas> content is not morphed; an <svg> is replaced as a whole when it differs
        if (m.tagName === 'svg' || m.tagName === 'TEMPLATE') {
          // a hexagon board's name holds its whole build (hexView.ts): the same name is the same picture, whatever jumps on it now
          if (!m.isEqualNode(n) && !m.parentElement?.classList.contains('hxb')) {
            m.replaceWith(n);
            cur = n.nextSibling;
            next = after;
            continue;
          }
        } else morphChildren(m, n);
      } else if (match.nodeValue !== next.nodeValue) match.nodeValue = next.nodeValue;
      cur = match.nextSibling;
    }
    next = after;
  }
  // whatever is left of the old screen
  while (cur) {
    const gone: ChildNode = cur;
    cur = cur.nextSibling;
    if (!isDecoration(gone)) gone.remove();
  }
}

/** Parse `html` once and patch `el` to match it; `prepare` may change the parsed copy first (emoji → icons). */
export function morph(el: Element, html: string, prepare?: (f: DocumentFragment) => void) {
  const t = document.createElement('template');
  t.innerHTML = html;
  prepare?.(t.content);
  morphChildren(el, t.content);
}

const bound = new WeakMap<Element, Set<string>>();
/** True the first time for (element, name): for listeners a render binds to an element a patch may keep. */
export function once(el: Element, name: string) {
  let s = bound.get(el);
  if (!s) bound.set(el, (s = new Set()));
  if (s.has(name)) return false;
  s.add(name);
  return true;
}
