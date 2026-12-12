import { expect, type Page } from '@playwright/test';

/**
 * Horizontal overflow on the Expo Web bundle, as a list of failure messages
 * (empty = pass). `documentElement.scrollWidth` alone can't fail: Expo's
 * web template (the `expo-reset` style in dist-web/index.html) sets
 * `body { overflow: hidden }`, which pins it to the viewport (the web Task
 * 1.5 audit hit the same trap with `overflow-x: hidden`). So three checks:
 *
 *   - `document.body.scrollWidth` past `innerWidth`.
 *   - the React root (`#root`, plus its first child, the app's own root
 *     view): `scrollWidth` past `clientWidth`.
 *   - any visible element, or run of text, whose right edge passes
 *     `innerWidth` by more than 1px. This also catches content a parent
 *     with `overflow: hidden` clips (RN Web's vertical ScrollView
 *     declares `overflow-x: hidden`, `overflow-y: auto`). Skipped: anything inside a real horizontal
 *     scroller (a box that declares `overflow-x: auto|scroll` and does not
 *     also scroll vertically: an RN `ScrollView horizontal`), text inside
 *     a `text-overflow: ellipsis` box (`numberOfLines` truncation by
 *     design), and anything already inside a reported element. Only the
 *     outermost offender is reported.
 */
export async function overflowFailures(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const inner = window.innerWidth;

    if (document.body.scrollWidth > inner + 1) {
      out.push(`body scrollWidth ${document.body.scrollWidth} > innerWidth ${inner}`);
    }
    const root = document.getElementById('root');
    for (const el of [root, root?.firstElementChild ?? null]) {
      if (el && el.scrollWidth > el.clientWidth + 1) {
        const name = el === root ? '#root' : '#root > :first-child';
        out.push(`${name} scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`);
      }
    }

    const describe = (el: Element): string => {
      let d = el.tagName.toLowerCase();
      const testid = el.getAttribute('data-testid');
      if (testid) return `${d}[data-testid="${testid}"]`;
      const label = el.getAttribute('aria-label');
      if (label) d += `[aria-label="${label.slice(0, 40)}"]`;
      const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ');
      if (!label && text) d += ` "${text.slice(0, 40)}${text.length > 40 ? '…' : ''}"`;
      // Name the nearest ancestor someone can grep for.
      const owner = el.parentElement?.closest('[data-testid]');
      if (owner) d += ` in [data-testid="${owner.getAttribute('data-testid')}"]`;
      return d;
    };

    const flagged = new Set<Element>();
    // A real horizontal scroller. Computed overflow-x alone cannot tell: in
    // CSS, when one axis is non-visible a `visible` on the other computes to
    // auto, so a box that declares only `overflow-y: auto` (overflow-x left
    // visible) also reads overflowX auto. RN Web's own vertical ScrollView
    // is not one of these (it declares `overflow-x: hidden`, see above), but
    // other boxes in the tree are. Overflow comes from the element's class,
    // so pin overflow-y to visible inline for a moment: if overflow-x was
    // only derived from y it drops back to visible. A box that also scrolls
    // vertically is a two-way scroller, not a rail, and is not excused.
    const hscroller = new Map<Element, boolean>();
    const isHScroller = (a: Element): boolean => {
      const known = hscroller.get(a);
      if (known !== undefined) return known;
      let result = false;
      const cs = getComputedStyle(a);
      if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') {
        let declared = cs.overflowX;
        const style = (a as HTMLElement).style;
        if (style && cs.overflowY !== 'visible') {
          const prev = style.getPropertyValue('overflow-y');
          const prio = style.getPropertyPriority('overflow-y');
          style.setProperty('overflow-y', 'visible', 'important');
          declared = getComputedStyle(a).overflowX;
          if (prev) style.setProperty('overflow-y', prev, prio);
          else style.removeProperty('overflow-y');
        }
        result =
          (declared === 'auto' || declared === 'scroll') && a.scrollHeight <= a.clientHeight + 1;
      }
      hscroller.set(a, result);
      return result;
    };
    const excused = (start: Element | null, isText: boolean): boolean => {
      for (let a = start; a && a !== document.body; a = a.parentElement) {
        if (flagged.has(a)) return true;
        if (isHScroller(a)) return true;
        if (isText) {
          const cs = getComputedStyle(a);
          if (cs.textOverflow === 'ellipsis' && cs.overflowX !== 'visible') return true;
        }
      }
      return false;
    };

    const offenders: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect();
      if (r.right <= inner + 1 || r.width === 0 || r.height === 0) continue;
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      if (excused(el.parentElement, false)) continue;
      flagged.add(el);
      offenders.push(`${describe(el)} right ${Math.round(r.right)}`);
    }
    // Text that spills out of its element's box (an unbroken word in a
    // narrow heading) leaves the element's own rect inside the viewport,
    // so measure the text itself.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const host = n.parentElement;
      if (!host || !(n.textContent ?? '').trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      if (r.right <= inner + 1 || r.width === 0) continue;
      if (!host.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      if (excused(host, true)) continue;
      flagged.add(host);
      offenders.push(`text of ${describe(host)} right ${Math.round(r.right)}`);
    }
    if (offenders.length) {
      const shown = offenders.slice(0, 6).join('; ');
      const more = offenders.length > 6 ? ` (+${offenders.length - 6} more)` : '';
      out.push(`past the viewport (${inner}): ${shown}${more}`);
    }
    return out;
  });
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  expect(await overflowFailures(page), 'horizontal overflow').toEqual([]);
}
