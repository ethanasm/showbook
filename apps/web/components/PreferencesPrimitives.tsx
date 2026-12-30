import type { ReactNode } from "react";
import "@/components/preferences/settings.css";

interface SettingRowProps {
  label: string;
  description?: string;
  children: ReactNode;
}

/**
 * One setting inside an opened settings row: label and description on the left, the
 * control on the right. The control wraps under the label when the card
 * is too narrow for both (CSS only, so there is no hydration flash).
 */
export function SettingRow({ label, description, children }: SettingRowProps) {
  return (
    <div className="set-row">
      <span className="set-row__label">
        {label}
        {description && <span className="set-row__desc">{description}</span>}
      </span>
      <div className="set-row__control">{children}</div>
    </div>
  );
}
