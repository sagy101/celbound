import type { Shortcut } from "../../lib/shortcut";
import { Icon } from "../../ui/primitives/icon";
import { ServiceMark } from "./ServiceMark";
import "./printing.css";

const captions = {
  setup: "Reading the site",
  assist: "Comparing search forms",
  series: "Finding the series",
  episode: "Finding the episode",
};

export function Printing({
  task,
  onCancel,
  service,
}: {
  service?: Shortcut;
  task: keyof typeof captions;
  onCancel: () => void;
}) {
  return (
    <div className="shortcut-print" data-task={task}>
      {service && <ServiceMark service={service} />}
      <svg aria-hidden="true" viewBox="0 0 108 58" fill="var(--ink)">
        <path
          className="print-streak"
          d="M0 12 43 14H0M18 7l38 2H18M0 38l52 2H0M0 46h65L0 49M4 23l48-2H4"
        />
        <g className="print-runner">
          <path d="M11 34Q16 24 31 28L25 23Q21 17 26 16Q30 15 32 21Q38 33 48 26L75 34 68 45 48 44 30 53 37 43 12 41 24 37Z" />
          <path d="M39 28 47 5 58 15 73 13 84 4 82 32Q78 46 54 40Z" />
          <path fill="var(--paper)" d="M44 28 50 20 58 25 75 18 80 26Q76 40 61 37Z" />
          <path d="m52 25 8 1-2 5-4-2Zm18-2 5-2-1 6-4 1ZM62 30h6l-2 4Z" />
          <path fill="var(--vermilion)" d="M44 34Q53 45 75 40L69 45 43 41 21 52 30 43 3 43Z" />
        </g>
        <g className="print-tool" stroke="var(--ink)" strokeWidth="3" fill="var(--paper)">
          {task === "episode" || task === "series" ? (
            <>
              <circle cx="91" cy="28" r="10" />
              <path strokeWidth="5" d="m97 35 9 9" />
              <path d="m87 24 3 1-2 3" />
            </>
          ) : task === "assist" ? (
            <path d="m91 9 4 13 11 3-11 4-4 14-4-14-10-4 10-3Z" />
          ) : (
            <>
              <path d="m77 21 23-4-2 24-21 4Z" />
              <path d="m82 28 13-3m-14 9 10-2" />
            </>
          )}
        </g>
      </svg>
      <span role="status">
        {service ? (
          <>
            <bdi>{service.name}</bdi>
            <small>{captions[task]}…</small>
          </>
        ) : (
          captions[task] + "…"
        )}
      </span>
      <button type="button" onClick={onCancel} aria-label="Cancel">
        {service ? <Icon name="close" /> : "Cancel"}
      </button>
    </div>
  );
}
