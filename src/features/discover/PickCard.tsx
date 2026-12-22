import { isNavigationClick } from "../../ui/navigation-click";
import { ShelfMark } from "../../ui/primitives/shelf-mark";
import { Icon } from "../../ui/primitives/icon";
import { PickNote } from "./PickNote";
import { NudityNotice } from "../preview/NudityNotice";
import { ReleaseRating, type ReadRating, type SubscribeRating } from "../preview/ReleaseRating";
import { previewHref } from "../preview/use-preview";
import { observe, type OnView } from "./measurement/observe";
import { useCallback, useState, type PointerEvent } from "react";
import { CatalogImage } from "../../ui/catalog-image";
import { KeyVisualCard } from "../../ui/effects/key-visual-card";
import { WhereToWatch } from "../streaming/WhereToWatch";
import type { Listings } from "../streaming/listings";
import type { Run, Operation } from "./usePickActions";
import type { DiscoverCard } from "./types";

export type Lookup = (id: number) => Promise<Listings>;

function tilt(e: PointerEvent<HTMLElement>) {
  if (e.pointerType !== "mouse") return;
  const box = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty(
    "--tilt",
    `${String(((e.clientX - box.left) / box.width - 0.5) * 7)}deg`,
  );
}
function Art({
  card,
  lead,
  tracked,
  open,
  link,
}: {
  card: DiscoverCard;
  lead: boolean;
  tracked: boolean;
  open: () => void;
  link: string;
}) {
  const focusTitle = () => {
    document.getElementById("pick-" + String(card.id))?.focus();
  };
  const [missingCover, setMissingCover] = useState<string | null>(null);
  const cover = lead && card.poster !== missingCover ? card.poster : null;
  const src = lead ? card.banner : card.poster;
  const fallback = cover ? null : (
    <span aria-hidden="true">{lead ? card.title : <Icon name="discover" />}</span>
  );
  return (
    <div
      className="discover-art"
      onPointerMove={tilt}
      onPointerLeave={(e) => {
        e.currentTarget.style.removeProperty("--tilt");
      }}
    >
      <div className="discover-plate">
        {src ? (
          <CatalogImage src={src} loading={lead ? "eager" : "lazy"}>
            {fallback}
          </CatalogImage>
        ) : (
          fallback
        )}
        <a
          className="story-hit"
          tabIndex={-1}
          aria-hidden="true"
          href={link}
          onClick={(e) => {
            if (!tracked && isNavigationClick(e)) {
              e.preventDefault();
              focusTitle();
              open();
            }
          }}
        />
        {cover && (
          <KeyVisualCard
            src={cover}
            title={card.title}
            opensDialog={!tracked}
            onUnavailable={(focused) => {
              if (focused) focusTitle();
              setMissingCover(cover);
            }}
            alt=""
            href={link}
            onOpen={tracked ? undefined : open}
            label={(tracked ? "Open show" : "Open story") + " · Celbound " + card.title}
          />
        )}
      </div>
    </div>
  );
}
// Some local explanations already contain the AniList score. Print it once as a fact.
export function pickReason(card: DiscoverCard) {
  const score = String(card.score) + "% on AniList";
  if (card.why === score) return "";
  return card.why === "A wildcard · " + score ? "A wildcard" : card.why;
}

export function pickStock(card: Pick<DiscoverCard, "tmdbId">) {
  return ["pulp", "pink", "canary", "cyan"][card.tmdbId % 4];
}

export function PickCard({
  card,
  lead,
  run,
  pending,
  retryHide,
  added,
  inserted,
  lookup,
  rate,
  subscribe,
  preview,
  onView,
  position,
}: {
  onView?: OnView | undefined;
  position: number;
  card: DiscoverCard;
  lead: boolean;
  run: Run;
  pending: Operation | null;
  retryHide?: boolean;
  added: boolean;
  inserted: boolean;
  lookup: Lookup | undefined;
  rate?: ReadRating | undefined;
  subscribe?: SubscribeRating | undefined;
  preview: (id: number, play?: { trusted: boolean }) => void;
}) {
  const measure = useCallback(
    (el: HTMLElement | null) => {
      if (el && onView)
        return observe(el, (kind) => {
          return onView({ id: card.id, position, lead, kind });
        });
    },
    [onView, card.id, position, lead],
  );
  const tracked = card.inLibrary || added;
  const providers = card.services.length ? "Worldwide · " + card.services.join(" · ") : undefined;
  const reason = pickReason(card);
  const facts = [card.premiere, ...card.genres.slice(0, 2)].filter(Boolean).join(" · ");
  const note = (
    <PickNote card={card} reason={reason} sourceStock={card.source && pickStock(card.source)} />
  );
  const href = tracked ? "/show/" + String(card.tmdbId) : previewHref(card.id);
  function open() {
    preview(card.id);
  }
  const adding = pending?.id === card.id && pending.kind === "add",
    dismissing = pending?.id === card.id && pending.kind === "dismiss";
  return (
    <article
      ref={onView ? measure : undefined}
      onClick={
        onView
          ? (event) => {
              if (!event.isTrusted || !(event.target instanceof Element)) return;
              // The title, plate and cover prevent navigation only when opening a story.
              if (
                !tracked &&
                event.defaultPrevented &&
                event.target.closest("a")?.getAttribute("href") === href
              )
                void onView({ id: card.id, position, lead, kind: "preview" });
              if (
                !event.defaultPrevented &&
                event.target.closest("details.pick-insert:not([open]) > summary")
              )
                void onView({ id: card.id, position, lead, kind: "explanation" });
            }
          : undefined
      }
      className={"discover-card" + (lead ? " discover-lead" : "")}
      data-banner={Boolean(card.banner)}
      data-stock={pickStock(card)}
    >
      <Art card={card} lead={lead} tracked={tracked} open={open} link={href} />
      <div className="discover-copy">
        <h3>
          <a
            id={"pick-" + String(card.id)}
            href={href}
            aria-haspopup={tracked ? undefined : "dialog"}
            title={tracked ? "Open show" : "Open story"}
            onClick={(e) => {
              if (!tracked && isNavigationClick(e)) {
                e.preventDefault();
                open();
              }
            }}
          >
            <span className="story-tab" aria-hidden="true">
              <Icon name={tracked ? "next" : "book"} />
            </span>
            {card.title}
          </a>
        </h3>
        {!card.wildcard && note}
        {facts && <p className="discover-facts">{facts}</p>}
        <div className="discover-rating">
          <ReleaseRating
            card
            animeId={card.id}
            tmdbId={card.tmdbId}
            ratingKey={card.ratingKey}
            read={rate}
            subscribe={subscribe}
            score={card.score}
          />
          {card.nudity && <NudityNotice />}
        </div>
        {lookup ? (
          <WhereToWatch id={card.tmdbId} title={card.title} load={lookup} providers={providers} />
        ) : (
          <p className="discover-services">{providers ?? "No streaming services listed"}</p>
        )}
        <div className="discover-actions">
          {card.inLibrary || added ? (
            <a
              className="discover-add"
              title="Open show"
              href={`/show/${String(card.tmdbId)}`}
              aria-label={`Open show · ${card.title}`}
            >
              {inserted ? <ShelfMark /> : <Icon name="library" />}
              <Icon name="next" />
            </a>
          ) : (
            <button
              className="discover-add"
              title={adding ? "Adding…" : "Add"}
              aria-busy={adding}
              aria-label={adding ? `Adding ${card.title}…` : `Add ${card.title}`}
              disabled={pending !== null}
              onClick={(event) => {
                run(card, "add", event.currentTarget);
              }}
            >
              <Icon name={adding ? "addVolume" : "add"} />
            </button>
          )}
          {card.trailer && (
            <button
              type="button"
              title="Trailer"
              aria-label={"Trailer · " + card.title}
              aria-haspopup="dialog"
              onClick={(event) => {
                const trusted =
                  event.isTrusted &&
                  !event.defaultPrevented &&
                  document.visibilityState === "visible";
                if (trusted) void onView?.({ id: card.id, position, lead, kind: "play" });
                preview(card.id, { trusted });
              }}
            >
              <Icon name="trailer" />
            </button>
          )}
          <button
            className="discover-dismiss"
            title={dismissing ? "Hiding…" : retryHide ? "Retry hiding" : "Not interested"}
            aria-busy={dismissing}
            disabled={pending !== null}
            aria-label={
              dismissing
                ? `Hiding ${card.title}…`
                : retryHide
                  ? `Retry hiding ${card.title}`
                  : `Not interested in ${card.title}`
            }
            data-hide={dismissing ? "pending" : retryHide ? "retry" : undefined}
            onClick={(event) => {
              run(card, "dismiss", event.currentTarget);
            }}
          >
            <Icon name={retryHide && !dismissing ? "retry" : "dismiss"} />
          </button>
        </div>
      </div>
      {card.wildcard && note}
    </article>
  );
}
