"use client";

import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { SettingRow } from "@/components/PreferencesPrimitives";

const sans = "var(--font-geist-sans)";

function formatDay(value: Date | string | null): string | null {
  if (!value) return null;
  return new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * MCP clients (Claude, Claude Code, ...) the user approved through the
 * /oauth/authorize consent page. Disconnecting revokes the grant, which
 * invalidates its access and refresh tokens immediately.
 */
export function ConnectedApps({ cardStyle }: { cardStyle: React.CSSProperties }) {
  const utils = trpc.useUtils();
  const list = trpc.mcpConnections.list.useQuery();
  const revoke = trpc.mcpConnections.revoke.useMutation({
    onSuccess: () => {
      toast.success("App disconnected");
      void utils.mcpConnections.list.invalidate();
    },
    onError: (err) => toast.error(err.message),
  });

  const rows = list.data ?? [];

  return (
    <div style={cardStyle} data-testid="connected-apps">
      {rows.length === 0 ? (
        <SettingRow
          label={list.isLoading ? "Loading…" : "No apps connected"}
          description="Add Showbook as a connector in Claude to ask about your shows"
          last
        >
          <span />
        </SettingRow>
      ) : (
        rows.map((row, i) => {
          const lastUsed = formatDay(row.lastUsedAt);
          return (
            <SettingRow
              key={row.id}
              label={row.clientName}
              description={`connected ${formatDay(row.createdAt)}${lastUsed ? ` · last used ${lastUsed}` : " · not used yet"}`}
              last={i === rows.length - 1}
            >
              <button
                type="button"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate({ id: row.id })}
                aria-label={`Disconnect ${row.clientName}`}
                style={{
                  fontFamily: sans,
                  fontSize: 11.5,
                  fontWeight: 500,
                  color: "var(--ink)",
                  background: "transparent",
                  border: "1px solid var(--rule-strong)",
                  padding: "6px 12px",
                  cursor: revoke.isPending ? "default" : "pointer",
                  flexShrink: 0,
                }}
              >
                Disconnect
              </button>
            </SettingRow>
          );
        })
      )}
    </div>
  );
}
