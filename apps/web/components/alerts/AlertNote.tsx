import type { LucideIcon } from "lucide-react";

/** Something to know before reading on: a moved sale, notifications that are off. */
export function AlertNote({ icon: Icon, title, text }: { icon: LucideIcon; title: string; text: string }) {
  return (
    <div className="al-note" role="status">
      <Icon size={20} aria-hidden="true" />
      <div>
        <strong>{title}</strong>
        {text}
      </div>
    </div>
  );
}
