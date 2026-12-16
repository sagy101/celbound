import { CloseButton } from "../../ui/primitives/button";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { StoryGuide, guideKeys, type Guide } from "./StoryGuide";
import { SeriesFacts } from "./SeriesFacts";
import { StoryPlate } from "./StoryPlate";
import { WhereToWatch } from "../streaming/WhereToWatch";
import type { Listings } from "../streaming/listings";
import type { Details } from "./details";
import type { TrailerInteraction } from "../research/exposure-event";
import { Trailer } from "../screening/Trailer";
import { revealSeasons } from "./reveal-seasons";
import { useDialogPress } from "../../ui/use-dialog-press";
import "./story.css";

interface StoryProps {
  id: number;
  guide?: Guide | undefined;
  releaseId?: number;
  fallbackFocusId?: string;
  title: string;
  poster: string | null;
  premiere?: string | null;
  rating?: ReactNode;
  why?: string;
  trailer?: string | null;
  playTrailer?: boolean;
  onScreeningStart?: () => void;
  onTrailer?: ((kind: TrailerInteraction) => void) | undefined;
  read?: ((id: number) => Promise<Details>) | undefined;
  lookup?: ((id: number) => Promise<Listings>) | undefined;
  close: () => void;
  children: ReactNode | ((info: Details | null) => ReactNode);
}
export function Story(props: StoryProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const press = useDialogPress();
  const label = useId();
  const index = props.guide?.index;
  // A catalog correction can remap the same release to a different series.
  const release = [props.releaseId, props.id].join("/");
  const fallback = props.fallbackFocusId;
  const last = useRef({ release, index, fallback });
  useLayoutEffect(() => {
    const el = ref.current;
    const opener = document.activeElement;
    const openingWidth = window.innerWidth;
    const openingHeight = window.innerHeight;
    el?.showModal();
    return () => {
      // Back may unmount both dialogs. Release the child before restoring the opener.
      el?.querySelector<HTMLDialogElement>("dialog[open]")?.close();
      el?.close();
      // Let history restore its scroll offset first. Keep a later focus change intact.
      const rotated = openingWidth !== window.innerWidth;
      if (opener && opener !== document.body && (rotated || openingHeight > window.innerHeight)) {
        requestAnimationFrame(() => {
          if (document.activeElement !== opener || document.querySelector("dialog[open]")) return;
          const { top, bottom } = opener.getBoundingClientRect();
          const dock = document.querySelector(".mast")?.getBoundingClientRect();
          const edge = dock && dock.top > 0 ? dock.top : window.innerHeight;
          if (top >= 0 && bottom <= edge) return;
          // A taller browser bar only needs a small lift to clear the dock and focus ring.
          const lift = Math.ceil(bottom - edge) + 8;
          // Respect the space Search reserves for its sticky index above long results.
          const start = parseFloat(getComputedStyle(opener).scrollMarginTop);
          if (!rotated && bottom > edge && top - lift >= start) {
            window.scrollBy({ top: lift, behavior: "instant" });
          } else {
            // If the full title cannot fit, keep its first line in view.
            opener.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
          }
        });
      }
      // Reloaded stories have no opener. A pending dismissal can also remove one.
      const id = last.current.fallback;
      // A closed dialog can still hold focus until React removes it.
      const active = document.activeElement;
      if (
        id &&
        (opener === document.body || !opener?.isConnected) &&
        (active === document.body || el?.contains(active))
      ) {
        document.getElementById(id)?.focus();
      }
    };
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    const from = last.current;
    last.current = { release, index, fallback };
    // A shelf can be renumbered without the reader turning to another release.
    if (!el || from.release === release) return;
    el.scrollTop = 0;
    let target = ".story-header > button";
    if (index !== undefined && from.index !== undefined && index !== from.index) {
      const side = index > from.index ? "next" : "previous";
      target = ".story-" + side;
      el.dataset.turn = side;
      const plate = el.querySelector<HTMLElement>(".story-plate");
      if (plate && el.dataset.lift) plate.style.setProperty("--curl", el.dataset.lift);
    } else delete el.dataset.turn;
    delete el.dataset.lift;
    el.querySelector<HTMLButtonElement>(target)?.focus({ preventScroll: true });
  }, [release, index, fallback]);
  return createPortal(
    <dialog
      className="story"
      ref={ref}
      aria-labelledby={label}
      {...press}
      onToggle={revealSeasons}
      onKeyDown={props.guide && guideKeys(props.guide)}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        props.close();
      }}
    >
      <Spread key={release} {...props} label={label} />
    </dialog>,
    document.body,
  );
}

// Keep the native dialog and its original opener. Each release gets fresh details and media.
function Spread({
  id,
  releaseId,
  label,
  guide,
  title,
  poster,
  premiere,
  rating,
  why,
  trailer,
  playTrailer = false,
  onScreeningStart,
  onTrailer,
  read,
  lookup,
  close,
  children,
}: StoryProps & { label: string }) {
  const guideRegion = useRef<HTMLElement>(null);
  const [attempt, retry] = useState(0);
  const [data, setData] = useState<Details | "error" | null>(null);
  useEffect(() => {
    if (!read) return;
    let live = true;
    void read(id).then(
      (result) => {
        if (live) setData(result);
      },
      () => {
        if (live) setData("error");
      },
    );
    return () => {
      live = false;
    };
  }, [attempt, id, read]);
  const info = data === "error" ? null : data;
  const seriesTrailer = releaseId === undefined && !trailer ? info?.seriesTrailer : undefined;
  const clip = trailer ?? seriesTrailer;
  // A Discover release can premiere years after the TV series began.
  const date = releaseId
    ? premiere
      ? "Release · " + premiere
      : "Release date unknown"
    : (premiere ?? info?.year);
  const name = title.length ? title : (info?.title ?? "Anime preview"),
    image = poster ?? info?.poster ?? info?.backdrop;
  return (
    <div className="story-spread" data-source={releaseId ? "discover" : "search"}>
      <StoryPlate image={image} guide={guide} />
      <div className="story-leaf">
        <div className="story-header">
          {guide ? <StoryGuide {...guide} title={name} /> : <strong>Celbound</strong>}
          <CloseButton onClick={close} />
        </div>
        <h2 id={label}>{name}</h2>
        {(date ?? read) && (
          <div className="story-line">{date ?? (data === null ? null : "Year unknown")}</div>
        )}
        {rating}
        {why && <p className="story-why">{why}</p>}
        <div className="story-actions">
          {info?.inLibrary ? (
            <a href={"/show/" + String(id)}>Open show</a>
          ) : typeof children === "function" ? (
            children(info)
          ) : (
            children
          )}
          {lookup && <WhereToWatch id={id} title={name} load={lookup} />}
        </div>
        {seriesTrailer && <small>Series trailer · TMDB</small>}
        {clip && (
          <Trailer
            url={clip}
            title={name}
            start={playTrailer && !seriesTrailer}
            onStart={onScreeningStart}
            onTrailer={onTrailer}
          />
        )}
        {read && (
          <section
            ref={guideRegion}
            aria-label="Series details"
            tabIndex={-1}
            className="story-details"
          >
            {data === null && (
              <p role="status" className="search-pending">
                Opening the story…
              </p>
            )}
            {data === "error" && (
              <div role="alert">
                Series details unavailable.{" "}
                <button
                  type="button"
                  onClick={() => {
                    guideRegion.current?.focus({ preventScroll: true });
                    setData(null);
                    retry(attempt + 1);
                  }}
                >
                  Retry details
                </button>
              </div>
            )}
            {info && <SeriesFacts info={info} heading={name} showYear={Boolean(releaseId)} />}
          </section>
        )}
      </div>
    </div>
  );
}
