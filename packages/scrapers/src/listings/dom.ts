import { DomUtils } from 'htmlparser2';

type Tree = Parameters<typeof DomUtils.textContent>[0];
type Node = Extract<Tree, { attribs: unknown }>;

/** Everything inside that has the class, in the order of the page. */
export const withClass = (root: Tree, name: string): Node[] =>
  // The library's own search by class wants the whole attribute to match.
  DomUtils.getElements({ class: (value?: string) => !!value && value.split(/\s+/).includes(name) }, root, true) as Node[];

/** Its text on one line, or null when there is none. */
export const textIn = (node: Tree | null | undefined): string | null =>
  (node && DomUtils.textContent(node).replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, 300)) || null;

/** Where a link leads, when that is a web page. */
export function linkOf(node: Node | undefined, base: string): string | null {
  const href = node?.attribs.href;
  if (!href || !URL.canParse(href, base)) return null;
  const url = new URL(href, base);
  return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
}
