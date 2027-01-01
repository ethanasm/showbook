import { assertPublicHttpUrl } from '@showbook/api';
import { POLITE_USER_AGENT, isAllowedByRobots, readCapped, throttle } from './runtime';
import { htmlToText, type PageText } from './html-text';

const TIMEOUT_MS = 20_000;
/** Bytes of HTML read from a page. Calendar pages run to a few hundred KB. */
const MAX_HTML_BYTES = 3_000_000;
const MAX_REDIRECTS = 5;

/**
 * The page can't be read, for a reason on the site's side. The message is
 * shown to the person who entered the address, so it says what to do.
 */
export class UnreadablePageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnreadablePageError';
  }
}

export class RobotsDisallowedError extends UnreadablePageError {
  constructor() {
    super("This site's robots.txt asks automated readers to stay away, so Showbook doesn't read it.");
    this.name = 'RobotsDisallowedError';
  }
}

export interface FetchedPage extends PageText {
  /** The address after redirects. */
  url: string;
}

/**
 * Fetch a calendar page and return its visible text. A plain HTTP request: no
 * scripts run, so a site that builds its calendar in the browser yields
 * nothing useful here.
 *
 * Redirects are followed by hand so each hop goes through the SSRF guard and
 * robots.txt. `fetch` would follow a public page to a private address.
 */
export async function fetchPage(startUrl: string): Promise<FetchedPage> {
  const { url, html } = await fetchHtml(startUrl);
  return { ...htmlToText(html, url), url };
}

/**
 * The same, with the page's source. `form` sends a form the page itself would
 * send, which must be answered without a redirect.
 */
export async function fetchHtml(
  startUrl: string,
  form?: Record<string, string>,
): Promise<{ url: string; html: string }> {
  let url = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHttpUrl(url);
    if (!(await isAllowedByRobots(url))) throw new RobotsDisallowedError();
    await throttle(new URL(url).host);

    let res: Response;
    try {
      res = await fetch(url, {
        ...(form && { method: 'POST', body: new URLSearchParams(form) }),
        headers: { 'User-Agent': POLITE_USER_AGENT, Accept: 'text/html' },
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw noAnswer(err);
    }
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      if (form) throw new UnreadablePageError('This site redirects its own form.');
      if (!URL.canParse(location, url)) {
        throw new UnreadablePageError('This site redirects to an address that is not valid.');
      }
      url = new URL(location, url).href;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new UnreadablePageError(statusMessage(res.status));
    }
    const type = res.headers.get('content-type') ?? '';
    if (!/html/i.test(type)) {
      await res.body?.cancel();
      throw new UnreadablePageError(
        `That address is a file (${type.split(';')[0] || 'unknown type'}), not a web page. Showbook can only read web pages.`,
      );
    }
    try {
      return { url, html: await readCapped(res, MAX_HTML_BYTES) };
    } catch (err) {
      throw noAnswer(err);
    }
  }
  // A visitor check that wants a cookie back sends us round in circles.
  throw new UnreadablePageError(
    'This site keeps redirecting Showbook instead of showing the page. It probably blocks automated readers.',
  );
}

function statusMessage(status: number): string {
  if (status === 404 || status === 410) {
    return `There is no page at that address (HTTP ${status}). Check it in your browser.`;
  }
  if (status === 401 || status === 403 || status === 429) {
    return `This site blocks automated readers (HTTP ${status}), so Showbook can't read it.`;
  }
  return `The site answered with an error (HTTP ${status}). Showbook will try again tonight.`;
}

function noAnswer(cause: unknown): UnreadablePageError {
  const err = new UnreadablePageError("The site didn't answer. Showbook will try again tonight.");
  err.cause = cause;
  return err;
}
