import { useHydrated } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { cancelOnInput, exposed } from "./focus-visible";
import { CatalogImage } from "./catalog-image";
import { followCards } from "./episode-rail";
import { canAnimate } from "./effects/motion-policy";
import { Icon } from "./primitives/icon";
import { Button } from "./primitives/button";
export type Stock = "pulp" | "pink" | "canary" | "cyan";
export interface EpisodePrint {
  id: string;
  showHref?: string;
  show: string;
  title: string;
  season: number;
  episode: number;
  stock: Stock;
  stillUrl: string | null;
  backdropUrl?: string;
  airDate: string | null;
}
export interface ReadyEpisode extends EpisodePrint {
  watchKey?: string;
  stale?: boolean;
  watched: number;
  total: number;
  ready: number;
}
function Numeral({ value }: { value: number }) {
  const digits = String(value).padStart(2, "0");
  const style: CSSProperties & { "--digits": number } = { "--digits": digits.length };
  return (
    <>
      <span className="episode-label">{`Episode ${String(value)}`}</span>
      <span style={style} className="numeral" aria-hidden="true">
        <small>EP</small>
        {digits}
      </span>
    </>
  );
}
function ShowTitle({ episode }: { episode: EpisodePrint }) {
  return <h3>{episode.showHref ? <a href={episode.showHref}>{episode.show}</a> : episode.show}</h3>;
}
// Use the decoded still or fallback, including images loaded before hydration.
function frameArtwork(image: HTMLImageElement) {
  image.toggleAttribute("data-upright", image.naturalHeight >= image.naturalWidth);
}
function Art({ episode, printable = false }: { episode: EpisodePrint; printable?: boolean }) {
  const style: CSSProperties & { "--letters": number } = { "--letters": episode.show.length };
  const print = (
    <span className="missing-art" aria-hidden="true" style={style}>
      <span>{episode.show}</span>
    </span>
  );
  if (!episode.stillUrl) return print;
  return (
    <CatalogImage onReady={frameArtwork} src={episode.stillUrl} printable={printable}>
      {episode.backdropUrl ? (
        <CatalogImage onReady={frameArtwork} src={episode.backdropUrl} printable={printable}>
          {print}
        </CatalogImage>
      ) : (
        print
      )}
    </CatalogImage>
  );
}
function hiddenTickCard(tick: HTMLButtonElement) {
  const card = tick.closest("article");
  const rail = card?.parentElement?.getBoundingClientRect();
  if (!rail) return null;
  const box = tick.getBoundingClientRect();
  return box.right <= rail.left || box.left >= rail.right ? card : null;
}
function EpisodeCard({
  episode: e,
  onWatch,
  pending,
  ready,
  distant,
  saving,
}: {
  episode: ReadyEpisode;
  onWatch: (id: string) => void;
  pending: boolean;
  ready: boolean;
  distant: boolean;
  saving: ReadyEpisode | undefined;
}) {
  const ink: CSSProperties & { "--filled": number } = {
    "--filled": e.watched / Math.max(1, e.total),
  };
  const tick = useRef<HTMLButtonElement>(null);
  // A refresh can reuse the same focused button for a new episode or correction.
  const target = e.watchKey ?? e.id;
  const pointer = useRef<{ id: number; target: string; x: number; y: number } | null>(null);
  const space = useRef<string | null>(null);
  const returnFocus = useRef(false);
  useLayoutEffect(() => {
    if (!returnFocus.current) return;
    if (pending)
      return cancelOnInput(() => {
        returnFocus.current = false;
      });
    returnFocus.current = false;
    // A swipe, a page scroll or a newly covered tick must not arm Enter
    // for the next episode of a show the reader can no longer see.
    if (document.activeElement === document.body && tick.current && exposed(tick.current))
      tick.current.focus({ preventScroll: true });
  }, [pending]);
  const label = `${e.show} season ${String(e.season)} episode ${String(e.episode)}`;
  return (
    <article
      className="stock-card"
      data-ready-episode={e.id}
      data-distant={distant}
      data-stock={e.stock}
    >
      <div className="card-art">
        <Art episode={e} printable />
        {pending && !e.stale ? (
          <span className="fraction watch-saving" role="status">
            {saving
              ? `Saving S${String(saving.season)} · E${String(saving.episode)}…`
              : "Saving watched status…"}
          </span>
        ) : (
          <span className="fraction">{`S${String(e.season)} · ${String(e.watched)} / ${String(e.total)} watched`}</span>
        )}
        <span className="season-ink" style={ink}>
          <progress aria-label="Season progress" value={e.watched} max={Math.max(e.total, 1)} />
        </span>
        <button
          type="button"
          ref={tick}
          onPointerDown={(event) => {
            if (event.isPrimary)
              pointer.current = { id: event.pointerId, target, x: event.clientX, y: event.clientY };
          }}
          onPointerMove={(event) => {
            const held = pointer.current;
            // A drag that ends back on the checkmark can still generate a click.
            if (
              held?.id === event.pointerId &&
              Math.hypot(event.clientX - held.x, event.clientY - held.y) > 8
            )
              pointer.current = null;
          }}
          onPointerLeave={(event) => {
            // Fast drags can leave before a move. A tap also leaves after release.
            if (event.buttons !== 0 && event.pointerId === pointer.current?.id)
              pointer.current = null;
          }}
          onPointerCancel={(event) => {
            if (event.pointerId === pointer.current?.id) pointer.current = null;
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            // After a swipe, reveal the focused show before a new press can mark it.
            const hidden = hiddenTickCard(event.currentTarget);
            if (hidden) {
              event.preventDefault();
              space.current = null;
              if (!event.repeat)
                hidden.parentElement?.scrollTo({ left: hidden.offsetLeft, behavior: "instant" });
              return;
            }
            if (event.key === " " && !event.repeat) space.current = target;
            // A held key can repeat after the next episode receives focus.
            if (event.key === "Enter" && event.repeat) event.preventDefault();
          }}
          onKeyUp={(event) => {
            if (event.key !== " ") return;
            if (space.current !== target || hiddenTickCard(event.currentTarget))
              event.preventDefault();
            space.current = null;
          }}
          className="tick"
          aria-label={saving?.id === e.id ? `Saving ${label}` : `Mark ${label} watched`}
          disabled={!ready || pending}
          onClick={(event) => {
            // A touchscreen laptop can have a primary mouse and touch at once.
            const click = event.nativeEvent;
            if (
              event.detail &&
              (pointer.current?.target !== target ||
                (click instanceof PointerEvent && click.pointerId !== pointer.current.id))
            ) {
              event.stopPropagation();
              return;
            }
            pointer.current = null;
            returnFocus.current = document.activeElement === tick.current;
            onWatch(e.id);
          }}
        >
          <Icon name="check" />
        </button>
      </div>
      <div className="card-body">
        <ShowTitle episode={e} />
        <div className="episode-lead">
          <Numeral value={e.episode} />
          <div className="episode-name">
            <span className="notation">
              S{e.season}
              <span aria-hidden="true"> · 第{e.episode}話</span>
            </span>
            <p>{e.title}</p>
          </div>
        </div>
        <footer>
          <div className="episode-facts">
            <span>{e.airDate && `Aired ${e.airDate}`}</span>
            <strong>{String(e.ready) + " ready"}</strong>
          </div>
        </footer>
      </div>
    </article>
  );
}
export function ContinueWatching({
  episodes,
  onWatch,
  pendingIds = [],
  saving,
}: {
  episodes: ReadyEpisode[];
  onWatch: (id: string) => void;
  pendingIds?: readonly string[];
  saving?: ReadonlyMap<string, ReadyEpisode>;
}) {
  const ready = useHydrated();
  const rail = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const current = Math.max(0, Math.min(index, episodes.length - 1));
  // Repeated taps advance from the requested card while the finger-driven
  // position still determines which cards need their full height.
  const scrolling = useRef<"native" | "pager" | null>(null);
  const [requested, setRequested] = useState<{ position: number; afterSnap?: HTMLElement } | null>(
    null,
  );
  const destination = Math.min(requested?.position ?? current, episodes.length - 1);
  // Native focus scrolling can finish before the swipe. Keep a new keyboard
  // target in view through both scrollends, until the reader moves again.
  const keyboardCard = useRef<HTMLElement | null>(null);
  function revealCard(track: HTMLDivElement) {
    const card = keyboardCard.current;
    if (
      card?.parentElement === track &&
      card.contains(document.activeElement) &&
      Math.abs(track.scrollLeft - card.offsetLeft) >= 1
    )
      track.scrollTo({ left: card.offsetLeft, behavior: "instant" });
  }
  function resumeScroll() {
    keyboardCard.current = null;
    if (scrolling.current === "pager") scrolling.current = null;
    setRequested(null);
  }
  function scrollToItem(position: number) {
    const track = rail.current;
    const item = track?.children.item(position);
    if (!track || !(item instanceof HTMLElement)) return;
    // A native swipe can finish snapping after a pager turn and undo it.
    // Wait only for that snap. Pager turns can still interrupt one another.
    if (scrolling.current === "native" && "onscrollend" in track) {
      setRequested({ position, afterSnap: item });
      return;
    }
    scrolling.current = "pager";
    const smooth = track.closest(".weekly-cover") && canAnimate();
    setRequested(smooth ? { position } : null);
    track.scrollTo({ left: item.offsetLeft, behavior: smooth ? "smooth" : "instant" });
  }
  function updatePosition(track: HTMLDivElement) {
    const first = track.firstElementChild;
    const second = first?.nextElementSibling;
    if (!(first instanceof HTMLElement && second instanceof HTMLElement)) return;
    const position = Math.round(track.scrollLeft / (second.offsetLeft - first.offsetLeft));
    setIndex(position);
    setRequested((target) => (position === target?.position && !target.afterSnap ? null : target));
  }
  const multiple = episodes.length > 1;
  // Collapsing to one card can end the gesture without a scrollend.
  if (!multiple && (requested || index !== 0)) {
    setRequested(null);
    setIndex(0);
  }
  useLayoutEffect(() => {
    scrolling.current = null;
    // The browser can restore the rail before hydration attaches onScroll.
    const track = rail.current;
    if (track?.scrollLeft) updatePosition(track);
  }, [multiple]);
  useLayoutEffect(() => {
    const track = rail.current;
    if (track?.closest(".weekly-cover")) return followCards(track, current);
  }, [current, episodes]);
  if (!episodes.length) return null;
  return (
    <section
      className="continue-section"
      aria-label="Continue watching"
      data-stock={episodes[destination]?.stock}
    >
      <div className="section-heading">
        <h2>Continue watching</h2>
        {multiple && (
          <div className="pager">
            <button
              type="button"
              aria-label="Previous show"
              disabled={!ready || destination === 0}
              onClick={() => {
                scrollToItem(destination - 1);
              }}
            >
              <Icon name="previous" />
            </button>
            {/* Size for the last position so a second tap still hits the arrow. */}
            <span
              aria-live="polite"
              style={{ minInlineSize: String(2 * String(episodes.length).length + 3) + "ch" }}
            >
              {current + 1} / {episodes.length}
            </span>
            <button
              type="button"
              aria-label="Next show"
              disabled={!ready || destination === episodes.length - 1}
              onClick={() => {
                scrollToItem(destination + 1);
              }}
            >
              <Icon name="next" />
            </button>
          </div>
        )}
      </div>
      <div
        ref={rail}
        className="episode-rail"
        tabIndex={ready ? undefined : 0}
        onPointerDown={resumeScroll}
        onFocus={(event) => {
          if (requested?.afterSnap) resumeScroll();
          if (scrolling.current !== "native" || !event.target.matches(":focus-visible")) return;
          keyboardCard.current = event.target.closest("article");
          revealCard(event.currentTarget);
        }}
        onBlur={() => {
          keyboardCard.current = null;
        }}
        onWheel={resumeScroll}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") resumeScroll();
        }}
        onScroll={(event) => {
          if (!multiple) return;
          scrolling.current ??= "native";
          updatePosition(event.currentTarget);
        }}
        onScrollEnd={(event) => {
          scrolling.current = null;
          if (!requested?.afterSnap) {
            revealCard(event.currentTarget);
            return;
          }
          if (event.currentTarget.children[requested.position] === requested.afterSnap)
            scrollToItem(requested.position);
          else setRequested(null);
        }}
      >
        {episodes.map((e, i) => (
          <EpisodeCard
            key={e.showHref ?? e.id}
            episode={e}
            distant={i < current - 1 || i > current + 4}
            onWatch={onWatch}
            ready={ready}
            pending={pendingIds.includes(e.id)}
            saving={saving?.get(e.id)}
          />
        ))}
      </div>
    </section>
  );
}
export function UpcomingRow({ episode: e }: { episode: EpisodePrint }) {
  return (
    <article className="upcoming" data-stock={e.stock}>
      <div className="tone">
        <Art episode={e} />
      </div>
      <div>
        <ShowTitle episode={e} />
        <div className="upcoming-line">
          <Numeral value={e.episode} />
          <span>{e.title}</span>
        </div>
      </div>
      {e.airDate && <span className="day-chip">{e.airDate}</span>}
    </article>
  );
}
export function UndoToast({ message, onUndo }: { message: string; onUndo: () => void }) {
  return (
    <div className="undo-toast">
      <span role="status">{message}</span>
      <Button type="button" onClick={onUndo}>
        Undo
      </Button>
    </div>
  );
}
