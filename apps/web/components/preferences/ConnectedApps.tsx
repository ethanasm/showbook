"use client";

import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import { SettingRow } from "@/components/PreferencesPrimitives";
import "./settings.css";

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
 * invalidates its access and refresh tokens immediately. Renders the rows
 * only; the caller supplies the card.
 */
export function ConnectedApps() {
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
    <div className="set-list" data-testid="connected-apps">
      {rows.length === 0 ? (
        <SettingRow
          label={list.isLoading ? "Loading…" : "No apps connected"}
          description="Add Showbook as a connector in Claude to ask about your shows"
        >
          {null}
        </SettingRow>
      ) : (
        rows.map((row) => {
          const lastUsed = formatDay(row.lastUsedAt);
          return (
            <SettingRow
              key={row.id}
              label={row.clientName}
              description={`connected ${formatDay(row.createdAt)}${lastUsed ? ` · last used ${lastUsed}` : " · not used yet"}`}
            >
              <Button
                variant="soft"
                size="sm"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate({ id: row.id })}
                aria-label={`Disconnect ${row.clientName}`}
              >
                Disconnect
              </Button>
            </SettingRow>
          );
        })
      )}
    </div>
  );
}
