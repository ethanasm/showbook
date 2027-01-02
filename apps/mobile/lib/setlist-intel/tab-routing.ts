/**
 * Phase 10 (mobile parity) — pure tab-routing helpers for the 4-tab
 * show-detail layout. Mirrors `apps/web/components/show-tabs/types.ts`
 * but lives in `apps/mobile/lib/` so it sits inside the mobile coverage
 * gate and can be exercised without React Native.
 *
 * The tab order is fixed across pre/post show so muscle memory survives
 * the lifecycle transition. See
 * `docs/specs/setlist-intelligence/show-page-redesign-2026-05-16.md`
 * for the canonical contract.
 */

export type ShowTabKey = 'overview' | 'setlist' | 'media' | 'notes';

export const SHOW_TAB_KEYS: readonly ShowTabKey[] = [
  'overview',
  'setlist',
  'media',
  'notes',
] as const;

export function parseShowTab(value: string | null | undefined): ShowTabKey {
  if (!value) return 'overview';
  return (SHOW_TAB_KEYS as readonly string[]).includes(value)
    ? (value as ShowTabKey)
    : 'overview';
}
