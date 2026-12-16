import { readDetails, readRating } from "../features/preview/command";
import { whereToWatch } from "../features/streaming/commands";
import { createFileRoute } from "@tanstack/react-router";
import type { Roster } from "../features/discover/measurement/roster";
import type { OnView } from "../features/discover/measurement/observe";
import { useState, useEffect, useCallback, useLayoutEffect, useRef } from "react";
import { bindViewReporter, createEditionCache } from "../features/discover/edition-cache";
import {
  reportView,
  discover,
  archive,
  addPick,
  dismiss,
  loadEditionRevision,
} from "../features/discover/commands";
import { DiscoverOpening } from "../features/discover/DiscoverOpening";
import {
  DiscoverPage,
  DiscoverUnavailable,
  type DiscoverData,
} from "../features/discover/DiscoverPage";

export const Route = createFileRoute("/discover")({
  loader: () => loadEditionRevision(),
  // Story hashes stay within this edition. Recheck on entry and explicit invalidation.
  shouldReload: ({ cause }) => cause === "enter",
  staleTime: 0,
  gcTime: 0,
  component: DiscoverRoute,
});

type Edition = DiscoverData & { issue: string | null; catalogConfigured: boolean };
// The server never stores an edition. React effects only run in the signed-in browser.
const cache = createEditionCache<Edition>();
const archiveCache = createEditionCache<DiscoverData["picks"]>();
function sendView(issue: string, view: Parameters<OnView>[0] | Roster) {
  return reportView({ data: { issue, ...view } });
}
function DiscoverRoute() {
  const snapshot = Route.useLoaderData();
  if (!snapshot)
    return (
      <DiscoverUnavailable>
        <h2>Picks are off</h2>
        <p>Seasonal and archive picks need AniList access. Your library is still available.</p>
        <a className="paper-button" href="/library">
          Browse Library
        </a>
      </DiscoverUnavailable>
    );
  return <DiscoverEdition {...snapshot} />;
}

function DiscoverEdition({
  revision,
  spotlight,
  eligibility,
}: NonNullable<Awaited<ReturnType<typeof loadEditionRevision>>>) {
  const [edition, setEdition] = useState<Edition | "failed" | null>(() => cache.peek(revision));
  // Midnight and background saves refresh the spotlight. Only entry and an
  // explicit retry can start a ranking, even if the loader sees a new revision.
  const [request, setRequest] = useState(() => ({ revision, send: bindViewReporter(sendView) }));
  useEffect(() => {
    let active = true;
    void cache
      .get(request.revision, () => discover())
      .then(
        (data) => {
          if (active) setEdition(data);
        },
        () => {
          if (active) setEdition("failed");
        },
      );
    return () => {
      active = false;
    };
  }, [request]);
  const loadArchive = useCallback(
    () => archiveCache.get(request.revision, () => archive()),
    [request.revision],
  );
  const issue = edition && edition !== "failed" ? edition.issue : null;
  const onView = useCallback<OnView>(
    (view) => {
      if (issue) return request.send(issue, view);
      return undefined;
    },
    [issue, request],
  );
  // The retry button is replaced by the opening. Keep keyboard focus on the
  // chapter until it settles, unless the reader has moved elsewhere.
  const retryFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!edition) return;
    const chapter = retryFocus.current;
    retryFocus.current = null;
    if (!chapter || document.activeElement !== chapter) return;
    const next = chapter.querySelector<HTMLElement>(
      edition === "failed" ? ".chapter-recovery button" : ".discover-page > section h2",
    );
    if (next instanceof HTMLHeadingElement) next.scrollIntoView({ block: "center" });
    next?.focus();
  }, [edition]);
  if (edition === "failed")
    return (
      <DiscoverUnavailable retry>
        <h2>Can’t load picks</h2>
        <p role="alert">Your library is still available.</p>
        <button
          type="button"
          className="paper-button"
          onClick={(event) => {
            if (event.detail === 0) {
              const chapter = event.currentTarget.closest("main");
              retryFocus.current = chapter;
              // Focusing Retry can leave the next heading above a short viewport.
              if (chapter && chapter.getBoundingClientRect().top < 0) chapter.scrollIntoView();
              chapter?.focus();
            }
            setEdition(null);
            setRequest({ revision, send: bindViewReporter(sendView) });
          }}
        >
          Try again
        </button>
      </DiscoverUnavailable>
    );
  if (!edition) return <DiscoverOpening spotlight={spotlight} />;
  return (
    <DiscoverPage
      data={edition}
      loadArchive={loadArchive}
      initialArchive={archiveCache.peek(request.revision)}
      eligibility={request.revision === revision ? undefined : eligibility}
      issue={issue}
      onRoster={request.send}
      onView={issue ? onView : undefined}
      onArchiveView={request.send}
      {...(edition.catalogConfigured ? { read: readDetails } : {})}
      rate={readRating}
      lookup={edition.catalogConfigured ? whereToWatch : undefined}
      add={(tmdbId, animeId) =>
        edition.catalogConfigured
          ? addPick({ data: { tmdbId, animeId } })
          : Promise.reject(new Error("Set the TMDB read token to add shows."))
      }
      dismiss={(animeId, tmdbId) => dismiss({ data: { animeId, tmdbId } })}
    />
  );
}
