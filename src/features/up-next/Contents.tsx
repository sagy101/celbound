import { isNavigationClick } from "../../ui/navigation-click";
import { cancelOnInput, clearReceipt, exposed } from "../../ui/focus-visible";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useEntryText } from "../../ui/entry-memory";
import { UpcomingRow, type EpisodePrint } from "../../ui/episodes";
import { Icon } from "../../ui/primitives/icon";
import "./contents.css";

interface Props {
  arrivals: EpisodePrint[];
  upcoming: EpisodePrint[];
}

function row(episode: EpisodePrint) {
  return <UpcomingRow episode={episode} key={episode.id} />;
}

function WeekLink({ airings }: { airings: string }) {
  const link = useRef<HTMLAnchorElement>(null);
  const [saved, save] = useEntryText("week-opener", "");
  // Only restore on a new mount of this history entry, never on the outgoing click.
  const [consume] = useState(() =>
    saved === "keyboard"
      ? () => {
          save("");
        }
      : null,
  );
  useLayoutEffect(() => {
    if (!consume) return;
    const frame = requestAnimationFrame(() => {
      consume();
      const target = link.current;
      if (
        !target ||
        document.activeElement !== document.body ||
        document.querySelector("dialog[open]")
      )
        return;
      target.focus({ preventScroll: true });
      if (!exposed(target)) target.scrollIntoView({ block: "center", behavior: "instant" });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [consume]);
  return (
    <a
      ref={link}
      href="/calendar?airing=next"
      aria-description={`Open Calendar at the next airing · ${airings}`}
      onClick={(event) => {
        if (!isNavigationClick(event)) return;
        save(event.detail === 0 ? "keyboard" : "");
      }}
    >
      Airing next 7 days
      <span aria-hidden="true">
        {airings} <Icon name="calendar" />
      </span>
    </a>
  );
}

// Rotation can move the focused row above the viewport or behind Undo
// without another focus event. Stop following when the reader moves on.
function followRotation(target: HTMLElement) {
  const orientation = matchMedia("(orientation: landscape)");
  function reveal() {
    if (document.activeElement !== target || exposed(target)) return;
    window.scrollBy({
      top: Math.floor(target.getBoundingClientRect().top - 8),
      behavior: "instant",
    });
  }
  // Wait for the rail to reclaim space after its cards resize. The first
  // animation frame can still precede the ResizeObserver measurement.
  let frame = 0;
  function rotate() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(reveal);
    });
  }
  orientation.addEventListener("change", rotate);
  const cancel = cancelOnInput(stop);
  function stop() {
    orientation.removeEventListener("change", rotate);
    cancelAnimationFrame(frame);
    cancel();
  }
  return stop;
}

export function Contents({ arrivals, upcoming }: Props) {
  const [saved, setSaved] = useEntryText("more-arrivals", "closed");
  const expanded = saved === "open";
  const stop = useRef<(() => void) | null>(null);
  useLayoutEffect(
    () => () => {
      stop.current?.();
    },
    [],
  );
  const list = useId();
  const [first, ...rest] = arrivals;
  if (!first && !upcoming.length) return null;
  const fold = rest.length > 0 && upcoming.length > 0;
  const airings = upcoming.length === 1 ? "1 episode" : String(upcoming.length) + " episodes";
  const title = "New since your last visit";
  return (
    <div
      className="weekly-contents"
      onFocus={({ target }) => {
        if (!target.matches(":focus-visible")) return;
        if (target.matches(".upcoming a")) clearReceipt(target);
        stop.current = followRotation(target);
      }}
    >
      {first && (
        <section className="new-releases">
          <h2>
            {fold ? (
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={list}
                onClick={() => {
                  setSaved(expanded ? "closed" : "open");
                }}
              >
                {title}{" "}
                <span>
                  {expanded ? "Less" : String(rest.length) + " more"}
                  <Icon name="next" />
                </span>
              </button>
            ) : (
              <span>{title}</span>
            )}
          </h2>
          {row(first)}
          {rest.length > 0 && (
            <div id={list} hidden={fold && !expanded}>
              {rest.map(row)}
            </div>
          )}
        </section>
      )}
      {upcoming.length > 0 && (
        <section className="week-releases">
          <h2>
            <WeekLink airings={airings} />
          </h2>
          {upcoming.map(row)}
        </section>
      )}
    </div>
  );
}
