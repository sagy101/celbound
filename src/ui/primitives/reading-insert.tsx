import type { ReactNode } from "react";
import "./reading-insert.css";

const stamps = {
  book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14 M5 9l4 1 M5 13l4 1 M15 10l4-1 M15 14l4-1",
  film: "M3 4h18v16H3z M3 8h18 M3 16h18 M8 4v4 M16 4v4 M8 16v4 M16 16v4 M12 8v8",
  star: "M10 3l2.5 6.5L19 12l-6.5 2.5L10 21l-2.5-6.5L1 12l6.5-2.5z M19 2v6 M16 5h6 M19 17v4 M17 19h4",
};

export function ReadingInsert({
  icon,
  className,
  label,
  children,
  accessibleLabel,
}: {
  icon: keyof typeof stamps;
  className: string;
  label: ReactNode;
  accessibleLabel?: string;
  children: ReactNode;
}) {
  return (
    <details className={"reading-insert " + className}>
      <summary aria-label={accessibleLabel}>
        <svg
          aria-hidden="true"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d={stamps[icon]} />
        </svg>
        {label}
      </summary>
      <div className="insert-copy">{children}</div>
    </details>
  );
}
