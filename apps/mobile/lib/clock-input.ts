/**
 * A start typed from a ticket: "7", "7:30", "7:30 PM" or "19:30", next to an
 * AM or PM choice. What is typed wins over the choice where it says so itself.
 */
export function parseClockInput(text: string, half: 'AM' | 'PM'): string | null {
  const match = /^(\d{1,2})(?:[:.]?([0-5]\d))?\s*([ap])?\.?m?\.?$/i.exec(text.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minutes = match[2] ?? '00';
  const said = match[3]?.toUpperCase();
  if (hour > 23 || (said && (hour === 0 || hour > 12))) return null;
  const twelve = hour >= 1 && hour <= 12;
  const pm = said ? said === 'P' : half === 'PM';
  const full = twelve ? (hour % 12) + (pm ? 12 : 0) : hour;
  return `${String(full).padStart(2, '0')}:${minutes}`;
}

/** "19:30" as the field and the choice next to it show it. */
export function clockParts(time: string): { text: string; half: 'AM' | 'PM' } {
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  return { text: `${hour % 12 || 12}:${String(minute).padStart(2, '0')}`, half: hour < 12 ? 'AM' : 'PM' };
}
