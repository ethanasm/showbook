/**
 * Row copy for the Me screen's CONNECTED APPS section (MCP clients the
 * user approved on the web consent page). Kept in lib/ so it sits inside
 * the mobile coverage gate; the section component is layout only.
 */
export interface ConnectedAppRow {
  id: string;
  clientName: string;
  createdAt: Date | string;
  lastUsedAt: Date | string | null;
}

function formatDay(value: Date | string): string {
  return new Date(value).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function connectedAppSubtitle(row: ConnectedAppRow): string {
  const connected = `Connected ${formatDay(row.createdAt)}`;
  return row.lastUsedAt
    ? `${connected} · last used ${formatDay(row.lastUsedAt)}`
    : `${connected} · not used yet`;
}
