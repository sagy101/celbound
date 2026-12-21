import type { Shortcut } from "../../lib/shortcut";
import "./printing.css";

export function ServiceMark({ service }: { service: Pick<Shortcut, "name" | "icon"> }) {
  const first = Array.from(service.name.trim())[0] ?? "✦";
  return (
    <span className="shortcut-mark" aria-hidden="true" data-stock={(first.codePointAt(0) ?? 0) % 3}>
      {service.icon ? (
        <img alt="" width="26" height="26" src={service.icon} />
      ) : (
        first.toUpperCase()
      )}
    </span>
  );
}
