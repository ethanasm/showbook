import type { ReactNode } from "react";
import "@/components/preferences/settings.css";

interface SettingRowProps {
  label: string;
  description?: string;
  children: ReactNode;
}

/**
 * One setting on a settings card: label and description on the left, the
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

interface SettingsCardProps {
  title: string;
  sub?: ReactNode;
  /** Right-aligned beside the title, e.g. a "3 / 10 regions" count. */
  aside?: ReactNode;
  id?: string;
  danger?: boolean;
  testId?: string;
  children: ReactNode;
}

/** A Datebook card with an h2 title, for the settings screens. */
export function SettingsCard({
  title,
  sub,
  aside,
  id,
  danger,
  testId,
  children,
}: SettingsCardProps) {
  return (
    <section
      id={id}
      data-testid={testId}
      className={`dbk-card set-card${danger ? " set-card--danger" : ""}`}
    >
      <div>
        <div className="set-card__head">
          <h2 className="set-card__title">{title}</h2>
          {aside}
        </div>
        {sub && <p className="set-card__sub">{sub}</p>}
      </div>
      {children}
    </section>
  );
}
