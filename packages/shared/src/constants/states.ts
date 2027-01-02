export const ShowState = {
  PAST: 'past',
  TICKETED: 'ticketed',
  WATCHING: 'watching',
} as const;
export type ShowState = (typeof ShowState)[keyof typeof ShowState];

/**
 * The one set of words for a show's status, on every screen of both apps.
 * The stored values stay `watching` / `ticketed` / `past`.
 */
export const SHOW_STATE_LABELS: Record<ShowState, string> = {
  watching: 'Watching',
  ticketed: 'Have tickets',
  past: 'Attended',
};

/** The matching verbs, for the buttons and menu items that set a status. */
export const SHOW_STATE_ACTIONS: Record<ShowState, string> = {
  watching: 'Watch',
  ticketed: 'I have tickets',
  past: 'I went',
};

/** What a past show can be besides attended. Stored in `shows.attendance`. */
export const ATTENDANCE_LABELS = { missed: 'Missed', sold: 'Sold' } as const;
export type Attendance = keyof typeof ATTENDANCE_LABELS;

/** What `shows.setAttendance` takes, in the order it is offered. */
export const ATTENDANCE_CHOICES = ['attended', 'missed', 'sold'] as const;
export type AttendanceChoice = (typeof ATTENDANCE_CHOICES)[number];

type Attended = { attendance?: Attendance | null; ticketStatus?: string | null };

/** The word for a past show: Attended, Missed, Sold or Cancelled. */
export function pastShowLabel({ attendance, ticketStatus }: Attended): string {
  if (attendance) return ATTENDANCE_LABELS[attendance];
  return ticketStatus === 'cancelled' ? 'Cancelled' : SHOW_STATE_LABELS.past;
}

/** False for a show its owner missed, sold or had cancelled. Leave those out of any count of shows, artists or venues. */
export function countsAsSeen({ attendance, ticketStatus }: Attended): boolean {
  return !attendance && ticketStatus !== 'cancelled';
}
