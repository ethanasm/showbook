/**
 * Pure helpers for the sign-in, first-run and system-state screens
 * (Datebook Task 4.9): the centred 480pt column, first-run progress and
 * step labels, the welcome screen's name and initials, the "last online"
 * line, storage figures for the over-quota screen, and the danger alert
 * colours. No React Native imports, so it unit-tests under tsx.
 */

import type { Breakpoint } from './responsive';
import { kindInk, kindTint, type ThemeMode } from './theme-utils';

/**
 * Sign-in, first run, offline, over quota and the error fallback are drawn
 * as a phone column; on medium and tablet they sit centred at this width
 * (design-system.md, mobile width classes).
 */
export const CENTERED_COLUMN_WIDTH = 480;

/** Undefined on phone (full width), else the 480pt cap. */
export function centeredColumnMaxWidth(bp: Breakpoint): number | undefined {
  return bp === 'phone' ? undefined : CENTERED_COLUMN_WIDTH;
}

export type ProgressSegment = 'done' | 'todo';

/**
 * One segment per first-run step. Steps up to and including the current one
 * are `done`. `step` is 1-based; out-of-range values clamp.
 */
export function progressSegments(step: number, total: number): ProgressSegment[] {
  const count = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
  const reached = Number.isFinite(step) ? Math.min(count, Math.max(0, Math.floor(step))) : 0;
  return Array.from({ length: count }, (_, i) => (i < reached ? 'done' : 'todo'));
}

/** "Step 2 of 4", or "Step 4 of 4 · Optional". */
export function firstRunStepLabel(step: number, total: number, optional = false): string {
  const base = `Step ${step} of ${total}`;
  return optional ? `${base} · Optional` : base;
}

export interface NamedUser {
  name: string | null;
  email: string;
}

/** First word of the name, else the capitalised email local part, else "friend". */
export function firstName(user: NamedUser): string {
  const name = user.name?.trim();
  if (name) return name.split(/\s+/)[0] ?? name;
  const local = user.email.split('@')[0] ?? '';
  if (!local) return 'friend';
  return local.charAt(0).toUpperCase() + local.slice(1);
}

/** Up to two initials: first and last word of the name, else the email's first letter. */
export function initials(user: NamedUser): string {
  const words = (user.name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length > 0) {
    const first = words[0]?.charAt(0) ?? '';
    const last = words.length > 1 ? (words[words.length - 1]?.charAt(0) ?? '') : '';
    return (first + last).toUpperCase();
  }
  return (user.email.charAt(0) || '?').toUpperCase();
}

/** "just now", "5m ago", "3h ago", "2d ago". Future or invalid dates read "just now". */
export function formatLastOnline(date: Date, now: number = Date.now()): string {
  const diffMs = now - date.getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return 'just now';
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

/** Bytes as "4.9 GB", "512 MB" or "12 KB". Negative or invalid input reads "0 KB". */
export function formatStorage(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`;
  if (bytes >= MB) return `${(bytes / MB).toFixed(0)} MB`;
  return `${Math.round(bytes / KB)} KB`;
}

/** Share of the quota used, clamped to 0..1. A missing limit reads as full. */
export function quotaFraction(used: number, limit: number): number {
  if (!Number.isFinite(used) || used <= 0) return 0;
  if (!Number.isFinite(limit) || limit <= 0) return 1;
  return Math.min(1, used / limit);
}

/**
 * Colours for an inline error alert: the theatre tint, whose ink is the
 * `danger` token in both modes (section 2.1), so the alert reads as danger
 * without a new token. `system-states.test.ts` pins the ink to `danger`.
 */
export function dangerAlertColors(mode: ThemeMode): { background: string; text: string } {
  return { background: kindTint('theatre', mode), text: kindInk('theatre', mode) };
}
