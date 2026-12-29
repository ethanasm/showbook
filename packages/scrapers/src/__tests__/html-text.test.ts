import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hasDates, htmlToText, MAX_PAGE_TEXT_CHARS } from '../html-text';

const BASE = 'https://www.example.org/calendar/';

describe('htmlToText', () => {
  // Markup seen on a real theatre's calendar: a show's title is only in the
  // poster's alt text, and the second poster's was copied from the first.
  it('keeps poster alt text, links and dates together', () => {
    const page = htmlToText(
      `<html><head><title>Events &amp; Tickets</title><style>p{color:red}</style></head><body>
       <div><div class="play"><a href="/season/lizard-boy/"><img src="a.png" alt="Lizard Boy"></a></div>
       <p>FEB 19 &#8211; APR 3, 2027</p></div>
       <div><div class="play"><a href="/season/perfect-daughter/"><img src="b.png" alt="Lizard Boy"></a></div>
       <p>FEB 25 &#8211; APR 3, 2027</p></div></body></html>`,
      BASE,
    );
    assert.equal(page.title, 'Events & Tickets');
    assert.deepEqual(page.text.split('\n'), [
      '[image: Lizard Boy] (https://www.example.org/season/lizard-boy/)',
      'FEB 19 – APR 3, 2027',
      '[image: Lizard Boy] (https://www.example.org/season/perfect-daughter/)',
      'FEB 25 – APR 3, 2027',
    ]);
    assert.ok(page.links.has('https://www.example.org/season/perfect-daughter/'));
  });

  it('skips scripts, styles and links that lead nowhere', () => {
    const page = htmlToText(
      `<p>Tonight</p><script>var x = "<p>Not a show</p>";</script><noscript>Turn on JS</noscript>
       <a href="#top">Top</a> <a href="mailto:a@b.c">Mail</a> <a href="javascript:void(0)">Go</a> <a>Plain</a>`,
      BASE,
    );
    assert.equal(page.text, 'Tonight\nTop Mail Go Plain');
    assert.equal(page.links.size, 0);
  });

  it('keeps inline text on one line, honours <base>, and caps the length', () => {
    const page = htmlToText(
      `<head><base href="https://tickets.example.org/"></head><p>Jan <b>5</b>, <a href="e/1">8 PM</a></p><p>${'x '.repeat(60_000)}</p>`,
      BASE,
    );
    assert.equal(page.text.split('\n')[0], 'Jan 5, 8 PM (https://tickets.example.org/e/1)');
    assert.equal(page.text.length, MAX_PAGE_TEXT_CHARS);
  });
});

describe('hasDates', () => {
  it('knows the ways calendars write a date', () => {
    for (const text of ['Dec 29', 'SEPT. 4', 'Friday 29 December', '3rd of x, 3rd May', 'Mon 12.28', '1/16', '2026-12-29']) {
      assert.ok(hasDates(text), text);
    }
  });

  it('is not fooled by an empty calendar page', () => {
    // What a calendar drawn by JavaScript leaves behind.
    const shell =
      '628 DIVISADERO\n415.771.1421\nCalendar (https://x.test/2026-01-05/)\nLoading...\n◀ Prev Month\nToday\nOpen 24/7\n21 Market St\nTickets from $12.50\n© 2026\n' +
      `We are committed to full accessibility and follow WCAG 2.2 ${'for all of our fans '.repeat(8)}`;
    assert.equal(hasDates(shell), false);
  });
});
