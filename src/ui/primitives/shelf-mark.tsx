import "./shelf-mark.css";

// One empty space on the shelf while saving. Only a confirmed insertion fills it.
export function ShelfMark({
  waiting = false,
  seat = false,
}: {
  waiting?: boolean;
  seat?: boolean;
}) {
  return (
    <span
      className="shelf-mark"
      aria-hidden="true"
      data-waiting={waiting || undefined}
      data-seat={seat || undefined}
    >
      <svg
        width="48"
        height="42"
        viewBox="0 0 48 42"
        fill="none"
        stroke="var(--ink)"
        strokeWidth="2"
        strokeLinejoin="round"
      >
        <path d="M2 37h44v3H2z" fill="currentColor" stroke="currentColor" />
        <path d="M6 13h8v23H6z" fill="var(--cyan)" />
        <path d="M14 9h8v27h-8z" fill="var(--pink)" />
        <path d="M7 18h6M7 30h6M15 14h6M15 28h6M15 31h6" />
        <g>
          <path d="M24 8h12v28H24z" fill="var(--canary)" />
          <path d="M24 23h12v7H24z" fill="var(--paper)" />
          <path d="M27 13h6m-6 4h6m-5 10h4" />
        </g>
      </svg>
    </span>
  );
}

export function ShelfConfirmation({ title }: { title: string }) {
  return (
    <span className="shelf-confirmation">
      <ShelfMark seat />
      <span>
        <strong>{title}</strong> added to your library
      </span>
    </span>
  );
}
