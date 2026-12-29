"use client";

import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import { SettingRow } from "@/components/PreferencesPrimitives";
import { SettingsExpandLine } from "./SettingsList";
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
 * The "AI assistants" row: MCP clients (Claude, Claude Code, ...) the user approved through the
 * /oauth/authorize consent page. Disconnecting revokes the grant, which
 * invalidates its access and refresh tokens immediately.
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
    <SettingsExpandLine
      id="ai-assistants"
      testId="connected-apps"
      icon={Sparkles}
      label="AI assistants"
      detail={
        list.isLoading
          ? "Checking…"
          : list.isError
            ? "Couldn't check"
            : rows.length === 0
              ? "None connected"
              : rows.length === 1
                ? `${rows[0]!.clientName} is connected`
                : `${rows.length} connected`
      }
    >
      {rows.length === 0 ? (
        <p className="set-note">
          Add Showbook as a connector in Claude to ask about your shows and add new ones.
        </p>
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
    </SettingsExpandLine>
  );
}
