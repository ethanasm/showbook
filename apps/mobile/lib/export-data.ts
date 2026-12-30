/**
 * "Download your data" on Me: fetch the same JSON file the web Settings page
 * downloads (`GET /api/account/export`) and hand it to the user.
 *
 * iOS opens the share sheet, which has Save to Files. Android's share sheet
 * can't take a file without another native module, so there the user picks a
 * folder and the file is written into it.
 *
 * Everything native is injected, so this runs under node:test; the real
 * pieces are in `lib/export-data-native.ts`.
 */

export interface ExportDeps {
  fetch: (
    url: string,
    init: { headers: Record<string, string> },
  ) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;
  /** Hand the file to the user. False when they backed out. */
  deliver: (fileName: string, json: string) => Promise<boolean>;
  now?: () => Date;
}

export type ExportResult = 'saved' | 'canceled';

export function exportFileName(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `showbook-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
}

/** A person closing the picker or the share sheet, which is not a failure. */
export function isPickerCancel(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const { code, message } = err as { code?: unknown; message?: unknown };
  return /cancell?ed/i.test(`${String(code ?? '')} ${String(message ?? '')}`);
}

export async function exportAccountData(
  apiUrl: string,
  token: string,
  deps: ExportDeps,
): Promise<ExportResult> {
  const response = await deps.fetch(`${apiUrl.replace(/\/$/, '')}/api/account/export`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`Export failed with status ${response.status}`);
  const json = await response.text();
  const name = exportFileName(deps.now?.() ?? new Date());
  try {
    return (await deps.deliver(name, json)) ? 'saved' : 'canceled';
  } catch (err) {
    if (isPickerCancel(err)) return 'canceled';
    throw err;
  }
}
