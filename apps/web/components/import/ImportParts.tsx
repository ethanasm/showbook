import type { ReactNode } from "react";
import "./import.css";

export function Note({ icon, title, tone, children }: { icon: ReactNode; title: string; tone?: "ok" | "check"; children: ReactNode }) {
  return (
    <div className={`imp-note${tone ? ` imp-note--${tone}` : ""}`}>
      {icon}
      <div>
        <strong>{title}</strong>
        <span>{children}</span>
      </div>
    </div>
  );
}

/** Where the details come from, or who can see them. */
export function Source({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="imp-source">
      <span className="imp-source__icon">{icon}</span>
      <div>
        <strong>{title}</strong>
        <span>{children}</span>
      </div>
    </div>
  );
}

export function Choice({ checked, onPick, label, detail, name = "import-choice" }: { checked: boolean; onPick: () => void; label: string; detail?: string; name?: string }) {
  return (
    <label className={`imp-choice${checked ? " imp-choice--on" : ""}`}>
      <input type="radio" name={name} checked={checked} onChange={onPick} />
      <span>
        <strong>{label}</strong>
        {detail && <span>{detail}</span>}
      </span>
    </label>
  );
}
