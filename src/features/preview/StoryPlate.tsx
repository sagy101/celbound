import { viewportZoomed } from "../../ui/viewport-zoom";
import { useLayoutEffect, useRef, type Touch, type TouchEvent } from "react";
import { CatalogImage } from "../../ui/catalog-image";
import type { Guide } from "./StoryGuide";
import { Icon } from "../../ui/primitives/icon";
import { useGestureCancel } from "../../ui/use-gesture-cancel";
import "./binding.css";

const words = new Intl.Segmenter("ja", { granularity: "word" });

// Give the first differing word its own line on matching long spines.
function spineName({ title, id }: NonNullable<Guide["previous"]>, neighbor?: string) {
  const full = <span id={id + "-title"}>{title}</span>;
  if (!neighbor || title === neighbor) return full;
  let index = 0;
  while (index < title.length && title[index] === neighbor[index]) index++;
  // Short common openings already fit at the top of the compact label.
  if (index < 8) return full;
  // Keep repeated punctuation together when the sequel adds a final mark.
  while (index > 0 && title[index] === title[index - 1] && /[!?！？]/.test(title.charAt(index)))
    index--;
  // If one number ends first (1 vs 12, II vs III), protect it too.
  const other = words.segment(neighbor).containing(index);
  if (other?.isWordLike && other.index < index) index--;
  let split = words.segment(title).containing(Math.min(index, title.length - 1))?.index;
  if (split === undefined) return full;
  // A changed ending can fall beyond the visible part of a single long word.
  if (index - split >= 5 && /^[a-z]+$/i.test(title.slice(split, index))) split = index - 2;
  if (split === 0) return full;
  if (title[split - 1] === "第") split--;
  // Keep a continuous description. A visual line break would add a space to Japanese.
  return (
    <>
      <i hidden id={id + "-title"}>
        {title}
      </i>
      <span>
        <i>{title.slice(0, split)}</i>
        <i>{title.slice(split)}</i>
      </span>
    </>
  );
}

function UnprintedJacket() {
  return (
    <svg className="story-imprint" viewBox="-12 -9 132 168" aria-hidden="true" fill="currentColor">
      <g transform="rotate(-5 54 75)">
        <path d="M2 3H104V146H2Z" fill="var(--paper)" stroke="var(--ink)" strokeWidth="3" />
        <path d="M4 5H103V139H4z" fill="var(--ink)" />
        <path d="M93 6v132M97 6v132M6 143h93" fill="none" stroke="var(--stock, var(--canary))" />
        <path d="M4 106l99-14v27L4 133zM53 18l9 29 26 8-26 9-9 29-9-29-27-9 27-8zM25 73l3 7 7 3-7 2-3 8-2-8-8-2 8-3zM77 22l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />
        <text
          x="15"
          y="126"
          transform="rotate(-8 15 126)"
          fill="var(--ink)"
          fontFamily="var(--display)"
          fontSize="12"
        >
          Celbound
        </text>
      </g>
    </svg>
  );
}

interface Pull {
  start: Touch;
  guide: Guide;
  direction: number;
}

export function StoryPlate({
  image,
  guide,
}: {
  image: string | null | undefined;
  guide: Guide | undefined;
}) {
  const pull = useRef<Pull | null>(null);
  const plate = useRef<HTMLDivElement>(null);

  function reset() {
    pull.current = null;
    if (!plate.current) return;
    delete plate.current.dataset.pull;
    plate.current.style.removeProperty("--curl");
  }

  // A disappearing binding can take the native touchend target with it.
  useLayoutEffect(reset, [guide?.previous?.id, guide?.next?.id]);

  useGestureCancel(reset);

  // A second finger can land and lift outside the plate between two local events.
  useLayoutEffect(() => {
    function interrupt(event: globalThis.TouchEvent) {
      if (pull.current && event.touches.length > 1) reset();
    }
    document.addEventListener("touchstart", interrupt, { capture: true, passive: true });
    return () => {
      document.removeEventListener("touchstart", interrupt, true);
    };
  }, []);

  // Leave browser edges, vertical scrolling and pinch zoom to the browser.
  function begin(event: TouchEvent<HTMLDivElement>) {
    reset();
    const start = event.touches.item(0);
    if (
      !guide ||
      event.touches.length !== 1 ||
      !start ||
      start.clientX < 32 ||
      start.clientX > innerWidth - 32 ||
      viewportZoomed()
    )
      return;
    pull.current = { start, direction: 0, guide };
  }

  function track(event: TouchEvent<HTMLDivElement>) {
    const action = pull.current;
    if (!guide || !action) return;
    const finger = event.touches.item(0);
    if (event.touches.length !== 1 || finger?.identifier !== action.start.identifier) {
      reset();
      return;
    }
    const x = action.start.clientX - finger.clientX;
    const y = action.start.clientY - finger.clientY;
    const horizontal = Math.abs(x) > 1.5 * Math.abs(y);
    if (!action.direction) {
      // Allow a brief diagonal start without delaying clear turns or reviving a scroll.
      const diagonal = !horizontal && Math.abs(x) >= Math.abs(y);
      if (Math.hypot(x, y) < (diagonal ? 20 : 10)) return;
    }
    const step = Math.sign(x);
    if (
      !horizontal ||
      (action.direction && action.direction !== step) ||
      guide.index + step < 0 ||
      guide.index + step >= guide.total
    ) {
      reset();
      return;
    }
    action.direction = step;
    const el = event.currentTarget;
    // Remember the edge while the paper settles. Each new spread mounts a fresh plate.
    el.dataset.pull = step > 0 ? "next" : "previous";
    el.dataset.edge = el.dataset.pull;
    el.style.setProperty("--curl", String(Math.abs(x)) + "px");
  }

  function end(event: TouchEvent<HTMLDivElement>) {
    const action = pull.current;
    reset();
    const finger = event.changedTouches.item(0);
    if (
      !guide ||
      !action?.direction ||
      event.touches.length ||
      viewportZoomed() ||
      finger?.identifier !== action.start.identifier
    )
      return;
    // A dismissal can replace the volume under the finger while a sheet is lifted.
    const side = action.direction > 0 ? "next" : "previous";
    if (guide[side]?.id !== action.guide[side]?.id) return;
    const travel = (action.start.clientX - finger.clientX) * action.direction;
    const threshold = Math.min(110, Math.max(60, event.currentTarget.clientWidth * 0.19));
    if (travel >= threshold && travel > 1.5 * Math.abs(action.start.clientY - finger.clientY)) {
      // The spread is replaced on a turn. Hand its last fold to the persistent dialog.
      const book = event.currentTarget.closest("dialog");
      if (book) book.dataset.lift = String(travel) + "px";
      guide.turn(guide.index + action.direction, event.isTrusted);
    }
  }

  return (
    <div
      ref={plate}
      className="story-plate"
      aria-hidden="true"
      onTouchStart={begin}
      onTouchMove={track}
      onTouchCancel={reset}
      onTouchEnd={end}
    >
      {image ? (
        <CatalogImage src={image} loading="eager">
          <UnprintedJacket />
        </CatalogImage>
      ) : (
        <UnprintedJacket />
      )}
      {guide && <span className="story-curl" />}
      {/* The printed spines activate the existing arrow buttons without extra tab stops. */}
      {(["previous", "next"] as const).map((side) => {
        const binding = guide?.[side];
        return (
          binding && (
            <label
              className="story-binding"
              data-side={side}
              data-stock={binding.stock}
              htmlFor={binding.id}
              title={binding.title}
              key={binding.id}
            >
              <b>
                <Icon name={side} />
              </b>
              {spineName(binding, guide[side === "previous" ? "next" : "previous"]?.title)}
            </label>
          )
        );
      })}
    </div>
  );
}
