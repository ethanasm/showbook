import { assertPublicHttpUrl } from '@showbook/api';

const POLITE_USER_AGENT =
  'Mozilla/5.0 (compatible; ShowbookBot/1.0; +https://showbook.ethanasm.me)';

const lastFetchByHost = new Map<string, number>();
const MIN_INTERVAL_MS = 2000;
/** RFC 9309 asks readers to handle at least this much. */
const MAX_ROBOTS_BYTES = 512_000;

/**
 * Throttle to one request per `MIN_INTERVAL_MS` per host. Idle waits silently
 * if we're hitting the same venue's site twice in a row.
 */
export async function throttle(host: string): Promise<void> {
  const last = lastFetchByHost.get(host) ?? 0;
  const elapsed = Date.now() - last;
  if (elapsed < MIN_INTERVAL_MS) {
    await new Promise((r) => setTimeout(r, Math.min(MIN_INTERVAL_MS, MIN_INTERVAL_MS - elapsed)));
  }
  lastFetchByHost.set(host, Date.now());
}

/**
 * Fetch and parse a venue's `/robots.txt`. Returns true when the path is
 * allowed for our user agent. Errors are treated as "allowed" — we don't
 * want a missing robots.txt to silently block scraping.
 */
export async function isAllowedByRobots(targetUrl: string): Promise<boolean> {
  try {
    const url = new URL(targetUrl);
    let robotsUrl = `${url.protocol}//${url.host}/robots.txt`;
    let res: Response;
    // Follow redirects by hand, so none can lead to a private address.
    for (let hop = 0; ; hop++) {
      await assertPublicHttpUrl(robotsUrl);
      res = await fetch(robotsUrl, {
        headers: { 'User-Agent': POLITE_USER_AGENT },
        redirect: 'manual',
        signal: AbortSignal.timeout(5_000),
      });
      const location = res.headers.get('location');
      if (res.status < 300 || res.status >= 400 || !location || hop === 3) break;
      robotsUrl = new URL(location, robotsUrl).href;
    }
    if (!res.ok) return true;
    return checkRobots(await readCapped(res, MAX_ROBOTS_BYTES), url.pathname + url.search);
  } catch {
    return true;
  }
}

/**
 * Whether robots.txt lets us read `path` (RFC 9309): the group that names us,
 * or else the `*` groups; within it the longest matching rule wins, and Allow
 * wins a tie. `*` and a closing `$` work in paths.
 */
export function checkRobots(robotsTxt: string, path: string): boolean {
  const rules: Record<'ours' | 'everyone', Array<{ allow: boolean; pattern: string }>> = {
    ours: [],
    everyone: [],
  };
  let agents: string[] = [];
  let named = false;
  let inRules = false;
  for (const raw of robotsTxt.split(/\r\n?|\n/)) {
    const [, key, value] = /^\s*([a-z-]+)\s*:\s*([^#]*)/i.exec(raw) ?? [];
    if (!key) continue;
    const field = key.toLowerCase();
    if (field === 'user-agent') {
      // Agent lines in a row share the rules after them.
      if (inRules) agents = [];
      inRules = false;
      agents.push(value!.trim().toLowerCase());
      if (agents.includes('showbookbot')) named = true;
    } else if (field === 'allow' || field === 'disallow') {
      inRules = true;
      const pattern = value!.trim();
      if (!pattern) continue;
      const rule = { allow: field === 'allow', pattern };
      if (agents.includes('showbookbot')) rules.ours.push(rule);
      if (agents.includes('*')) rules.everyone.push(rule);
    }
  }
  const best = (named ? rules.ours : rules.everyone)
    .filter((rule) => matchesRobotsPath(rule.pattern, path))
    .sort((a, b) => b.pattern.length - a.pattern.length || Number(b.allow) - Number(a.allow))[0];
  return best?.allow ?? true;
}

/** No regular expression: the site writes the pattern, and could write a slow one. */
function matchesRobotsPath(pattern: string, path: string): boolean {
  const toEnd = pattern.endsWith('$');
  const [first = '', ...rest] = (toEnd ? pattern.slice(0, -1) : pattern).split('*');
  if (!path.startsWith(first)) return false;
  let at = first.length;
  const last = toEnd ? rest.pop() : undefined;
  for (const piece of rest) {
    const found = path.indexOf(piece, at);
    if (found === -1) return false;
    at = found + piece.length;
  }
  if (!toEnd) return true;
  if (last === undefined) return at === path.length;
  return path.length - last.length >= at && path.endsWith(last);
}

/** Read at most `maxBytes`, then stop: the page's owner sets its size, not us. */
export async function readCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return '';
  const charset = /charset=["']?([\w-]+)/i.exec(res.headers.get('content-type') ?? '')?.[1];
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset ?? 'utf-8');
  } catch {
    decoder = new TextDecoder();
  }
  const reader = res.body.getReader();
  let html = '';
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) return html + decoder.decode();
    total += value.byteLength;
    html += decoder.decode(value, { stream: true });
  }
  await reader.cancel();
  return html;
}

export { POLITE_USER_AGENT };
