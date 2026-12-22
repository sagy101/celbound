import type { TrailerInteraction } from "../research/exposure-event";
import { ArchiveSection, useArchive } from "./ArchiveSection";
import { withoutFanSource } from "./fan-credits";
import { restoreStoryFocus } from "../screening/restore-story-focus";
import { CloseButton, ReloadButton } from "../../ui/primitives/button";
import { lineupChange } from "./lineup";
import { flushSync } from "react-dom";
import { ShelfConfirmation } from "../../ui/primitives/shelf-mark";
import { CategoryEmpty, SeasonShelf } from "./SeasonShelf";
import { useSeasonShelf } from "./use-season-shelf";
import { useSeasonMeasurement, useRoster, type OnRoster } from "./measurement/roster";
import { distinctViews, reportView, type OnView } from "./measurement/observe";
import { ReleaseRating, type ReadRating } from "../preview/ReleaseRating";
import { NudityNotice } from "../preview/NudityNotice";
import { useReleaseReader } from "../preview/use-release-reader";
import { usePreview } from "../preview/use-preview";
import { Story } from "../preview/Story";
import type { Details } from "../preview/details";
import { useEntryText } from "../../ui/entry-memory";
import { useCreditReturn } from "./use-credit-return";
import { usePickLimit } from "./use-pick-limit";
import { useMemo, useState, type ReactNode } from "react";
import { Icon } from "../../ui/primitives/icon";
import { PickCard, pickReason, pickStock, type Lookup } from "./PickCard";
import { usePickActions, type AddPick } from "./usePickActions";
import type { DiscoverCard, DiscoverData } from "./types";
import { canAnimate } from "../../ui/effects/motion-policy";
import "./discover.css";
import "./jacket.css";
import "./lineup.css";

export type { DiscoverData } from "./types";
// A delayed hide must not remove an open story or issue a second native Back.
// Retain only the current print alongside its visible neighbors until the next turn.
function previewShelf(
  id: number | null,
  hidden: ReadonlySet<number>,
  sections: { all: DiscoverCard[]; visible: DiscoverCard[]; heading: string }[],
) {
  for (const { all, visible, heading } of sections) {
    const card = all.find((item) => item.id === id);
    if (!card) continue;
    const dismissed = hidden.has(card.id);
    const shelf = dismissed
      ? all.filter((item) => item === card || visible.includes(item))
      : visible;
    const index = shelf.indexOf(card);
    const target = dismissed ? (shelf[index + 1] ?? shelf[index - 1]) : card;
    return {
      card,
      dismissed,
      shelf: index === -1 ? undefined : shelf,
      fallbackFocusId: index !== -1 && target ? "pick-" + String(target.id) : heading,
    };
  }
  return {
    card: undefined,
    shelf: undefined,
    dismissed: false,
    fallbackFocusId: "discover-season",
  };
}

function binding(card: DiscoverCard | undefined) {
  return card && { id: "turn-to-" + String(card.id), title: card.title, stock: pickStock(card) };
}

function reserveNoticeSpace(notice: HTMLDivElement | null) {
  const page = notice?.parentElement;
  if (!notice || !page) return;
  const messages = notice.firstElementChild;
  const measure = () => {
    page.style.setProperty("--notice-height", String(notice.offsetHeight) + "px");
    if (messages instanceof HTMLElement)
      messages.tabIndex = messages.scrollHeight > messages.clientHeight ? 0 : -1;
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(notice);
  if (messages) observer.observe(messages);
  return () => {
    observer.disconnect();
    page.style.removeProperty("--notice-height");
  };
}

export function DiscoverPage({
  data,
  loadArchive,
  initialArchive,
  eligibility,
  onView,
  issue,
  onRoster,
  onArchiveView,
  add,
  dismiss,
  lookup,
  read,
  rate,
}: {
  data: DiscoverData;
  loadArchive?: () => Promise<DiscoverCard[]>;
  initialArchive?: DiscoverCard[] | null;
  eligibility?: { tracked: number[]; dropped: number[]; dismissed: number[] } | undefined;
  issue?: string | null;
  onRoster?: OnRoster;
  onView?: OnView | undefined;
  onArchiveView?: (issue: string, view: Parameters<OnView>[0]) => ReturnType<OnView>;
  rate?: ReadRating;
  read?: (id: number) => Promise<Details>;
  lookup?: Lookup | undefined;
  add: AddPick;
  dismiss: (id: number, tmdbId: number) => Promise<void>;
}) {
  const { hidden: hiddenHere, added, notices, run, clear } = usePickActions(add, dismiss);
  const archive = useArchive(loadArchive, data, initialArchive);
  const ratings = useReleaseReader(rate, data, archive.all);
  const rememberCredit = useCreditReturn(archive.status === "loading");
  const archiveIssue = archive.all[0]?.archiveIssue;
  const archiveInteractions = archive.all[0]?.archiveInteractions;
  const { researchInteractions } = data;
  const seasonal = useMemo(
    () =>
      onView && {
        picks: distinctViews(onView, researchInteractions),
        sequels: distinctViews(onView, researchInteractions, "sequels"),
        upcoming: distinctViews(onView, researchInteractions, "upcoming"),
      },
    [onView, researchInteractions],
  );
  const measureArchive = useMemo(
    () =>
      archiveIssue && onArchiveView
        ? distinctViews((view) => onArchiveView(archiveIssue, view), archiveInteractions)
        : undefined,
    [archiveIssue, onArchiveView, archiveInteractions],
  );
  // A background save can make a pick ineligible while its story is open.
  // Reuse the dismissal path to keep the reader's place until they close it.
  const hidden = new Set(hiddenHere);
  let releases = data.sequels;
  let seasonPicks = data.picks;
  let supplements = data.categoryPicks ?? [];
  let archivePicks = archive.all;
  if (eligibility) {
    const tracked = new Set(eligibility.tracked);
    const dropped = new Set(eligibility.dropped);
    for (const id of eligibility.dismissed) hidden.add(id);
    for (const card of [...data.picks, ...supplements, ...data.upcoming, ...archive.all]) {
      if (tracked.has(card.tmdbId)) hidden.add(card.id);
    }
    const unavailable = (id: number) => !tracked.has(id) || dropped.has(id);
    // The grid and open story must share each revised card for page turns and attribution.
    const credit = (card: DiscoverCard) =>
      card.source && unavailable(card.source.tmdbId) ? withoutFanSource(card) : card;
    seasonPicks = data.picks.map(credit);
    supplements = supplements.map(credit);
    archivePicks = archive.all.map(credit);
    releases = data.sequels.map((card) => {
      const parent = card.source?.tmdbId;
      if (dropped.has(card.tmdbId) || (parent !== undefined && unavailable(parent)))
        hidden.add(card.id);
      return { ...card, inLibrary: tracked.has(card.tmdbId) };
    });
  }
  const working = notices.some((n) => n.pending);
  const [selected, setService] = useEntryText("upcoming-service", "");
  const { limit, more, reset } = usePickLimit("upcoming");
  const visible = (cards: DiscoverCard[]) => cards.filter((c) => !hidden.has(c.id));
  const story = usePreview();
  const season = useSeasonShelf(seasonPicks, hidden, story.id, supplements, archivePicks);
  const borrowed = season.earlier;
  const measureEarlier = useSeasonMeasurement(measureArchive, season.theme, 1);
  const measurePicks = useSeasonMeasurement(seasonal?.picks, season.theme, season.page);
  const picks = season.picks,
    sequels = visible(releases),
    upcoming = visible(data.upcoming);
  const localCount = picks.filter((pick) => pick.localFill).length;
  // A borrowed volume has one focus target and one attribution on the page.
  const earlier = visible(archivePicks).filter((card) => !borrowed.includes(card));
  const printed = earlier.slice(0, archive.limit);
  const services = [...new Set(data.upcoming.flatMap((c) => c.services))].sort();
  const service = services.includes(selected) ? selected : "";
  const filtered = upcoming.filter((c) => !service || c.services.includes(service));
  const shown = filtered.slice(0, limit);
  useRoster(
    onRoster,
    data.picks.length || season.theme !== "For You" ? issue : null,
    "picks",
    picks,
    sequels.length === 0,
    null,
    false,
    season.theme,
    season.page,
  );
  useRoster(onRoster, data.sequels.length ? issue : null, "sequels", sequels, true);
  useRoster(
    onRoster,
    data.upcoming.length ? issue : null,
    "upcoming",
    shown,
    false,
    limit,
    !!service,
  );
  useRoster(
    onRoster,
    season.theme !== "For You" ? archive.issue : null,
    "archive",
    borrowed,
    false,
    null,
    true,
    season.theme,
  );
  useRoster(onRoster, archive.issue, "archive", printed, false, archive.limit);
  const [screening, setScreening] = useState<{ id: number; trusted: boolean } | null>(null);
  // Keep a borrowed volume in the same preview if a pending save hides it.
  const [borrowedStory, setBorrowedStory] = useState<number | null>(null);
  const retainEarlier = (id: number) => {
    setBorrowedStory(borrowed.some((item) => item.id === id) ? id : null);
  };
  function open(id: number, play?: { trusted: boolean }) {
    setScreening(play ? { id, ...play } : null);
    retainEarlier(id);
    story.open(id);
  }
  const { card, shelf, dismissed, fallbackFocusId } = previewShelf(story.id, hidden, [
    {
      all: [
        ...seasonPicks,
        ...supplements,
        ...archivePicks.filter(
          (item) => borrowed.includes(item) || (item.id === borrowedStory && hidden.has(item.id)),
        ),
      ],
      visible: [...picks, ...borrowed],
      heading: "discover-season",
    },
    { all: releases, visible: sequels, heading: "discover-season" },
    { all: archivePicks, visible: printed, heading: "discover-archive" },
    { all: data.upcoming, visible: shown, heading: "discover-upcoming" },
  ]);
  // The modal lives outside the observed article. Use the visible grid's
  // position, since a dismissed volume can remain in the open binding.
  function readStory(target: DiscoverCard, interaction?: "browse" | TrailerInteraction) {
    if (document.visibilityState !== "visible") return;
    for (const [items, feature, measure] of [
      [picks, sequels.length === 0, measurePicks],
      [borrowed, false, measureEarlier],
      [sequels, true, seasonal?.sequels],
      [shown, false, seasonal?.upcoming],
      [printed, false, measureArchive],
    ] as const) {
      const slot = items.indexOf(target);
      if (slot < 0 || !measure) continue;
      const placement = { id: target.id, position: slot + 1, lead: feature && slot === 0 };
      // A frame response or deadline alone cannot qualify a view.
      if (interaction !== "trailer-frame" && interaction !== "trailer-timeout")
        void reportView(() => measure({ ...placement, kind: "action" }));
      if (interaction) void measure({ ...placement, kind: interaction });
      return;
    }
  }
  const index = card && shelf ? shelf.indexOf(card) : -1;
  const guide =
    card && shelf && shelf.length > 1
      ? {
          index,
          previous: binding(shelf[index - 1]),
          next: binding(shelf[index + 1]),
          total: shelf.length,
          turn: (destination: number, trusted: boolean) => {
            const target = shelf[destination];
            if (target && target !== card) {
              setScreening(null);
              retainEarlier(target.id);
              story.turn(target.id);
              if (trusted) readStory(target, "browse");
            }
          },
        }
      : undefined;
  const pending = notices.some((n) => n.id === story.id && n.pending);
  const cards = (items: DiscoverCard[], feature: boolean, measure?: OnView) =>
    items.map((c, i) => (
      <PickCard
        key={c.id}
        position={i + 1}
        onView={measure}
        rate={ratings.card}
        subscribe={ratings.subscribe}
        card={c}
        lookup={lookup}
        preview={open}
        lead={feature && i === 0}
        run={run}
        retryHide={notices.some((n) => n.id === c.id && n.kind === "dismiss" && n.error)}
        pending={notices.find((n) => n.id === c.id && n.pending) ?? null}
        added={added.some((item) => item.tmdbId === c.tmdbId)}
        inserted={added.some((item) => item.id === c.id && item.inserted)}
      />
    ));
  return (
    <div
      className="discover-page"
      onClick={rememberCredit}
      data-jacket={card && pickStock(card)}
      data-unfold={card && canAnimate() ? "" : undefined}
    >
      {card && (
        <Story
          guide={guide}
          releaseId={card.id}
          fallbackFocusId={fallbackFocusId}
          id={card.tmdbId}
          title={card.title}
          rating={
            <>
              <ReleaseRating
                animeId={card.id}
                tmdbId={card.tmdbId}
                ratingKey={card.ratingKey}
                read={ratings.story}
                score={card.score}
              />
              {card.nudity && <NudityNotice />}
            </>
          }
          why={pickReason(card)}
          premiere={card.premiere}
          poster={card.poster}
          trailer={card.trailer}
          playTrailer={screening?.id === card.id}
          onTrailer={
            screening?.trusted === false
              ? undefined
              : (kind) => {
                  readStory(card, kind);
                }
          }
          onScreeningStart={() => {
            setScreening(null);
          }}
          read={read}
          lookup={lookup}
          close={story.close}
        >
          {dismissed ? (
            <strong role="status" className="story-hidden">
              <Icon name="dismiss" /> Hidden from Discover
            </strong>
          ) : card.inLibrary || added.some((item) => item.tmdbId === card.tmdbId) ? (
            <a ref={restoreStoryFocus} href={"/show/" + String(card.tmdbId)}>
              Open show
            </a>
          ) : (
            <button
              ref={restoreStoryFocus}
              type="button"
              disabled={pending}
              onClick={(e) => {
                if (e.isTrusted) readStory(card);
                run(card, "add", e.currentTarget);
                story.close();
              }}
            >
              Plan series
            </button>
          )}
        </Story>
      )}
      {sequels.length > 0 && (
        <section>
          <header>
            <h2 tabIndex={-1}>Sequels &amp; new seasons</h2>
          </header>
          <div className="discover-grid">{cards(sequels, true, seasonal?.sequels)}</div>
        </section>
      )}
      <section>
        <header>
          <h2 id="discover-season" tabIndex={-1}>
            {season.theme === "For You" ? "For you this season" : "For you by category"}
          </h2>
          <span>{data.season}</span>
        </header>
        {picks.length > 0 && data.ranking === "claude" && (
          <p className="ranking-note">
            <Icon name="discover" />
            {localCount === 0
              ? "Ranked with Claude"
              : localCount === picks.length
                ? "Ranked locally"
                : "Claude and local picks"}
          </p>
        )}
        {picks.length > 0 && data.ranking === "unavailable" && (
          <p className="ranking-note">Using local picks while Claude is unavailable.</p>
        )}
        <SeasonShelf shelf={season}>
          {picks.length > 0 && (
            <div className="discover-grid">{cards(picks, sequels.length === 0, measurePicks)}</div>
          )}
          {borrowed.length > 0 && (
            <div className="category-earlier">
              <h3>From earlier seasons</h3>
              <div className="discover-grid">{cards(borrowed, false, measureEarlier)}</div>
            </div>
          )}
          {!picks.length &&
            !borrowed.length &&
            (loadArchive && archive.status === "loading" && season.theme !== "For You" ? (
              <p className="discover-empty" role="status">
                Checking earlier seasons…
              </p>
            ) : (
              <CategoryEmpty theme={season.theme} />
            ))}
        </SeasonShelf>
      </section>
      {loadArchive && (
        <ArchiveSection archive={archive} visible={earlier} hasEarlier={borrowed.length > 0}>
          {cards(printed, false, measureArchive)}
        </ArchiveSection>
      )}
      <section>
        <header>
          <h2 id="discover-upcoming" tabIndex={-1}>
            Upcoming
          </h2>
          <span>{data.nextSeason}</span>
        </header>
        {services.length > 0 && (
          <label className="discover-filter">
            Streaming service
            <select
              aria-label="Streaming service"
              value={service}
              onChange={(e) => {
                const reprint = lineupChange(e.currentTarget, "filter");
                flushSync(() => {
                  setService(e.target.value);
                  reset();
                });
                reprint?.();
              }}
            >
              <option value="">All services</option>
              {services.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        )}
        {filtered.length ? (
          <div className="discover-grid">{cards(shown, false, seasonal?.upcoming)}</div>
        ) : (
          <p className="discover-empty">
            {service
              ? "No more upcoming titles on this service."
              : data.upcoming.length
                ? "No more upcoming titles."
                : "No upcoming titles mapped yet."}
          </p>
        )}
        {filtered.length > limit && (
          <button
            className="paper-button discover-more"
            onClick={(event) => {
              const reprint = lineupChange(event.currentTarget, "more");
              const first = filtered[limit];
              flushSync(more);
              if (first) document.getElementById("pick-" + String(first.id))?.focus();
              reprint?.();
            }}
          >
            Show more upcoming titles <Icon name="next" />
          </button>
        )}
      </section>
      <DiscoverCredits regional={Boolean(lookup)} />
      {notices.length > 0 && (
        <div
          ref={reserveNoticeSpace}
          className={"undo-toast discover-notice" + (working ? " discover-working" : "")}
        >
          <div role="region" aria-label="Discover updates">
            {notices.map((notice) => (
              <p key={notice.id} role={notice.error ? "alert" : "status"}>
                {notice.inserted ? <ShelfConfirmation title={notice.title} /> : notice.text}
              </p>
            ))}
          </div>
          {!working && notices.some((notice) => notice.reload) && (
            <ReloadButton className="notice-reload" aria-label="Reload Discover" />
          )}
          {!working && (
            <CloseButton
              label="Dismiss"
              onClick={(event) => {
                clear(event.detail === 0);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function DiscoverCredits({ regional }: { regional: boolean }) {
  return (
    <section className="discover-credit" aria-labelledby="discover-credits">
      <header>
        <h2 id="discover-credits">Credits</h2>
        <img src="/tmdb.svg" alt="TMDB" width="108" height="14" />
      </header>
      <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
      <p>
        AniList lists services worldwide.
        {regional && " Open the TV listing for regional options from JustWatch via TMDB."}
      </p>
    </section>
  );
}

export function DiscoverUnavailable({
  children,
  retry = false,
}: {
  children: ReactNode;
  retry?: boolean;
}) {
  return (
    <>
      <section
        className={
          retry ? "issue-section issue-empty chapter-recovery" : "issue-section issue-empty"
        }
      >
        {children}
      </section>
      <div className="discover-page">
        <DiscoverCredits regional={false} />
      </div>
    </>
  );
}
