export interface IcsEvent {
  uid: string;
  summary: string;
  /**
   * Either whole days (YYYY-MM-DD; `endDate` is the last day and defaults to
   * `startDate`) or two instants.
   */
  when: { startDate: string; endDate?: string | null } | { start: Date; end: Date };
  location?: string;
  description?: string;
  url?: string;
  /**
   * For a calendar that is read again: a copy with a higher `sequence` takes
   * the place of the one before. `changedAt` is when it went up.
   */
  revision?: { sequence: number; changedAt: Date; status: 'confirmed' | 'tentative' | 'cancelled' };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** YYYYMMDD, `plusDays` after a YYYY-MM-DD date. */
function formatDay(ymd: string, plusDays = 0): string {
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
  const day = new Date(Date.UTC(y!, (m ?? 1) - 1, (d ?? 1) + plusDays));
  return day.toISOString().slice(0, 10).replace(/-/g, '');
}

function formatUtc(d: Date): string {
  return (
    String(d.getUTCFullYear()) +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    'T' +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds()) +
    'Z'
  );
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function foldLine(line: string): string {
  // By octets, as the format counts them, and never inside a character.
  const size = (text: string) => new TextEncoder().encode(text).length;
  if (size(line) <= 75) return line;
  const parts = [''];
  let used = 0;
  for (const char of line) {
    const bytes = size(char);
    if (used + bytes > 75) {
      parts.push(' ');
      used = 1;
    }
    parts[parts.length - 1] += char;
    used += bytes;
  }
  return parts.join('\r\n');
}

function prop(name: string, value: string): string {
  return foldLine(`${name}:${value}`);
}

export function buildIcs(events: IcsEvent[], calendar?: { name: string; refreshHours: number }): string {
  const out: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Showbook//Showbook//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];
  if (calendar) {
    out.push(prop('X-WR-CALNAME', escapeText(calendar.name)));
    // A wish. Each calendar app keeps its own schedule.
    out.push(`REFRESH-INTERVAL;VALUE=DURATION:PT${calendar.refreshHours}H`, `X-PUBLISHED-TTL:PT${calendar.refreshHours}H`);
  }
  const now = new Date();
  for (const ev of events) {
    out.push('BEGIN:VEVENT');
    out.push(prop('UID', ev.uid));
    out.push(prop('DTSTAMP', formatUtc(now)));
    if ('start' in ev.when) {
      out.push(prop('DTSTART', formatUtc(ev.when.start)));
      out.push(prop('DTEND', formatUtc(ev.when.end)));
    } else {
      const { startDate, endDate } = ev.when;
      const lastDay = endDate && endDate > startDate ? endDate : startDate;
      out.push(prop('DTSTART;VALUE=DATE', formatDay(startDate)));
      // An all-day DTEND is the day after the last one.
      out.push(prop('DTEND;VALUE=DATE', formatDay(lastDay, 1)));
    }
    out.push(prop('SUMMARY', escapeText(ev.summary)));
    if (ev.location) out.push(prop('LOCATION', escapeText(ev.location)));
    if (ev.description) out.push(prop('DESCRIPTION', escapeText(ev.description)));
    if (ev.url) out.push(prop('URL', ev.url));
    if (ev.revision) {
      const { sequence, changedAt, status } = ev.revision;
      out.push(`SEQUENCE:${sequence}`, prop('LAST-MODIFIED', formatUtc(changedAt)), `STATUS:${status.toUpperCase()}`);
      if (status !== 'confirmed') out.push('TRANSP:TRANSPARENT');
    }
    out.push('END:VEVENT');
  }
  out.push('END:VCALENDAR');
  return out.join('\r\n') + '\r\n';
}

export function slugifyForFilename(value: string): string {
  // Cap input before any regex pass so unbounded user-supplied strings can't
  // drive worst-case backtracking; the final slice is just to enforce the
  // output cap after collapsing runs of non-alphanumerics.
  const bounded = value.slice(0, 200);
  return (
    bounded
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'event'
  );
}
