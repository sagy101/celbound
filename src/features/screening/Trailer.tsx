import { useCinema } from "../cinema/context";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { TrailerInteraction } from "../research/exposure-event";
import { cancelOnInput } from "../../ui/focus-visible";
import { restoreStoryFocus } from "./restore-story-focus";
import { restoreScreeningFocus, watchScreening } from "./watch-screening";
import "./screening.css";

// The sticky guide can cover Play even with the fallback panel centered.
// Keep both actions in view when they fit, otherwise use the viewing link.
function positionFallback(panel: HTMLElement, focused?: Element) {
  const sheet = panel.closest("dialog");
  const guide = sheet?.querySelector(".story-header");
  const controls = panel.querySelector(".screening-controls");
  const link = panel.querySelector("a");
  if (!sheet || !guide || !link || !controls?.contains(document.activeElement)) return;
  const view = window.visualViewport;
  // Only the browser can pan a pinched page sideways to a new Tab target.
  if (focused && view && view.width < innerWidth)
    focused.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  const top = Math.max(guide.getBoundingClientRect().bottom, view?.offsetTop ?? 0);
  const bottom = Math.min(
    sheet.getBoundingClientRect().bottom,
    (view?.offsetTop ?? 0) + (view?.height ?? innerHeight),
  );
  const row = controls.getBoundingClientRect();
  if (row.top >= top && row.bottom <= bottom) return;
  const fits = row.height <= bottom - top;
  const box = fits ? row : (focused ?? link).getBoundingClientRect();
  if (box.top < top || box.bottom > bottom)
    sheet.scrollBy({ top: (box.top + box.bottom - top - bottom) / 2, behavior: "instant" });
  if (!fits && !focused && document.activeElement !== link) return link;
}

// A font swap can unwrap the link and move Play under the guide.
// Once the reader moves, leave their new position alone.
function settleFallback(panel: HTMLElement) {
  const sheet = panel.closest("dialog");
  if (!sheet || document.fonts.status !== "loading") return;
  // As during playback, don't mistake native scroll anchoring for a pan.
  const anchor = sheet.style.overflowAnchor;
  sheet.style.overflowAnchor = "none";
  let aligned = sheet.scrollTop;
  const view = window.visualViewport;
  const left = view?.offsetLeft;
  const top = view?.offsetTop;
  const height = view?.height;
  let waiting = true;
  const moved = () => {
    if (
      sheet.scrollTop !== aligned ||
      view?.offsetLeft !== left ||
      view?.offsetTop !== top ||
      view?.height !== height
    )
      cancel();
  };
  const cancel = () => {
    if (!waiting) return;
    waiting = false;
    stop();
    sheet.style.overflowAnchor = anchor;
    resize.disconnect();
    sheet.removeEventListener("scroll", moved);
    view?.removeEventListener("scroll", moved);
    view?.removeEventListener("resize", moved);
  };
  const position = () => {
    moved();
    if (!waiting) return;
    positionFallback(panel)?.focus({ preventScroll: true });
    aligned = sheet.scrollTop;
  };
  const stop = cancelOnInput(cancel);
  const resize = new ResizeObserver(position);
  if (panel.parentElement) resize.observe(panel.parentElement);
  sheet.addEventListener("scroll", moved);
  view?.addEventListener("scroll", moved);
  view?.addEventListener("resize", moved);
  void document.fonts.ready.then(() => {
    position();
    cancel();
  });
  return cancel;
}

export function Trailer({
  url,
  title,
  start,
  onStart,
  onTrailer,
}: {
  url: string;
  title: string;
  start: boolean;
  onStart: (() => void) | undefined;
  onTrailer?: ((kind: TrailerInteraction) => void) | undefined;
}) {
  const externalOnly = useCinema()?.status === "connected";
  const [state, setState] = useState<
    "closed" | "opening" | "mounted" | "loaded" | "small" | "stalled"
  >(start && !externalOnly ? "opening" : "closed");
  // Keep the originating placement and consent until this request settles.
  const pending = useRef(start && !externalOnly ? onTrailer : undefined);
  const [responded, setResponded] = useState(false);
  // A catalog correction must not pass the original Play gesture to a new clip.
  const [source, setSource] = useState(url);
  if (source !== url || (externalOnly && state !== "closed")) {
    setSource(url);
    setResponded(false);
    setState("closed");
  }
  const loaded = state === "loaded";
  const open = state === "opening" || state === "mounted" || loaded;
  const stalled = state === "stalled";
  const tooSmall = state === "small";
  const controls = useId();
  const [skip, setSkip] = useState(false);
  const passage = useRef<number | null>(null);
  const screening = useRef<HTMLDivElement>(null);
  const id = /^https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})$/.exec(url)?.[1];
  // If the entire panel goes away, even its Play button cannot receive focus.
  const attach = useCallback((panel: HTMLDivElement | null) => {
    screening.current = panel;
    const restore = restoreStoryFocus(panel);
    return () => {
      restore?.();
      screening.current = null;
    };
  }, []);
  useEffect(() => {
    if (open) return;
    if (stalled) pending.current?.("trailer-timeout");
    pending.current = undefined;
  }, [open, stalled]);
  useEffect(() => {
    if (start) onStart?.();
  }, [start, onStart]);
  useLayoutEffect(() => {
    const panel = screening.current;
    if (!tooSmall || !panel) return;
    panel.scrollIntoView({ block: "center", behavior: "instant" });
    positionFallback(panel)?.focus({ preventScroll: true });
    return settleFallback(panel);
  }, [tooSmall]);
  useEffect(() => {
    if (!open || !screening.current) return;
    return watchScreening(screening.current, setState);
  }, [open]);

  if (!id) return null;
  // The story's press guard compares IDs when a finger or Space is released.
  const clip = controls + "-" + id;
  return (
    <div className="screening" ref={attach} data-open={open}>
      <div
        className="screening-controls"
        onFocus={(event) => {
          // After a pan, Tab and Shift+Tab choose which action to reveal.
          if (tooSmall && screening.current && event.target.matches(":focus-visible"))
            positionFallback(screening.current, event.target);
        }}
      >
        {!externalOnly && (
          <button
            id={clip + (open ? "-close" : "-play")}
            type="button"
            aria-expanded={open}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.repeat) event.preventDefault();
            }}
            onClick={(event) => {
              if (!open) {
                pending.current =
                  event.isTrusted &&
                  !event.defaultPrevented &&
                  document.visibilityState === "visible"
                    ? onTrailer
                    : undefined;
                pending.current?.(responded ? "trailer-replay" : "play");
                setResponded(false);
              }
              // Restore only on an explicit close. Scrolling away, hiding the
              // tab or opening another dialog must leave the reader in place.
              const panel = screening.current;
              if (panel) {
                const top = panel.getBoundingClientRect().top;
                if (!open) passage.current = top;
                else if (passage.current !== null)
                  panel
                    .closest("dialog")
                    ?.scrollBy({ top: top - passage.current, behavior: "instant" });
              }
              setSkip(false);
              setState(open ? "closed" : "opening");
            }}
          >
            {open ? "Close trailer" : stalled ? "Retry trailer" : "Play trailer"}
          </button>
        )}
        <a
          id={clip + "-external"}
          href={url}
          target="_blank"
          rel="noreferrer"
          onClick={(event) => {
            if (event.isTrusted && !event.defaultPrevented) onTrailer?.("trailer-external");
          }}
        >
          Watch on YouTube
        </a>
        {open && (
          <div className="screening-cue">
            <small className="screening-hint" role="status">
              <span aria-hidden={loaded}>Opening trailer…</span>
              <span aria-hidden={!loaded}>Use the speaker for sound. No video? Try YouTube.</span>
            </small>
            {!loaded && !skip && (
              <button
                className="screening-skip"
                id={clip + "-skip"}
                type="button"
                ref={restoreScreeningFocus}
                onClick={() => {
                  setSkip(true);
                }}
              >
                Skip artwork
              </button>
            )}
          </div>
        )}
      </div>
      {stalled && (
        <small className="screening-stall" role="status">
          Trailer didn’t respond.
        </small>
      )}
      {tooSmall && <small role="status">Open on YouTube for more room.</small>}
      {open && (
        <div className="screening-frame">
          {state !== "opening" && (
            <iframe
              ref={restoreScreeningFocus}
              title={title + " trailer"}
              src={
                "https://www.youtube-nocookie.com/embed/" + id + "?playsinline=1&autoplay=1&mute=1"
              }
              allow="autoplay; fullscreen; encrypted-media"
              allowFullScreen
              onLoad={(event) => {
                // Loading the frame tells us nothing about playback or audio.
                if (event.isTrusted && state === "mounted" && pending.current) {
                  pending.current("trailer-frame");
                  pending.current = undefined;
                  setResponded(true);
                }
                setState((current) => (current === "mounted" ? "loaded" : current));
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
