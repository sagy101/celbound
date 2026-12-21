import { readShowEdition } from "../features/show/show-edition-command";
import { useViewing } from "../features/settings/viewing";
import { undoHeaders } from "../features/show/undo-tab";
import { refreshChapter } from "../ui/refresh-chapter";
import { WhereToWatch } from "../features/streaming/WhereToWatch";
import { episodeOptions, viewingTarget } from "../features/streaming/viewing-target";
import { whereToWatch } from "../features/streaming/commands";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { ShowPage } from "../features/show/components/ShowPage";
import { loadShow, readShowTrailer, saveFinishVote, updateShow } from "../features/show/commands";

export const Route = createFileRoute("/show/$tmdbId")({
  loader: ({ params }) => loadShow({ data: Number(params.tmdbId) }),
  component: ShowRoute,
});
function ShowRoute() {
  const {
    show,
    catalogConfigured,
    editionEnabled,
    hasShortcuts: savedShortcuts,
    shortcutRevision: savedRevision,
    vote,
    guideRevision,
    editRevision: revision,
  } = Route.useLoaderData();
  const router = useRouter();
  const { hasShortcuts, shortcutRevision } = useViewing();
  // Settings can change after this route loads, or on a different device between visits.
  const directory =
    catalogConfigured ||
    ((savedRevision ?? 0) > (shortcutRevision ?? 0)
      ? savedShortcuts
      : (hasShortcuts ?? savedShortcuts));
  if (!show)
    return (
      <section className="issue-empty">
        <h2>Show not found</h2>
        <a className="paper-button" href="/library">
          Return to Library
        </a>
      </section>
    );
  const today = new Date().toISOString().slice(0, 10);
  const progressKeys = (season?: number) => {
    const target = viewingTarget(show, today, season);
    return {
      automatic: JSON.stringify([revision, target]),
      // A rewatch shares the season schedule but does not follow the next gap.
      selected: JSON.stringify([show.name, target?.upcoming]),
    };
  };
  return (
    <ShowPage
      key={JSON.stringify([show.tmdbId, show.addedAt])}
      show={show}
      today={today}
      finish={{
        vote,
        save: async (choice, expected) => {
          const result = await saveFinishVote({
            data: { tmdbId: show.tmdbId, choice, expected, addedAt: show.addedAt },
          });
          await refreshChapter(router);
          return result;
        },
      }}
      readEdition={editionEnabled ? readShowEdition : undefined}
      readTrailer={catalogConfigured ? readShowTrailer : undefined}
      streaming={
        directory && (
          <WhereToWatch
            id={show.tmdbId}
            title={show.name}
            progressKeys={progressKeys()}
            shortcutsOnly={!catalogConfigured}
            load={whereToWatch}
          />
        )
      }
      seasonStreaming={
        directory
          ? (season, pin) => (
              <WhereToWatch
                id={show.tmdbId}
                title={show.name}
                season={season}
                episodes={episodeOptions(show, today, season)}
                onOpen={pin}
                progressKeys={progressKeys(season)}
                shortcutsOnly={!catalogConfigured}
                load={whereToWatch}
              />
            )
          : undefined
      }
      onChange={async (action) => {
        const origin = router.history.location.state.__TSR_key;
        const { tmdbId } = show;
        const batch =
          action.kind === "season" || action.kind === "upTo"
            ? { guideRevision, marks: show.episodes.map((e) => e.changedAt) }
            : undefined;
        const result = await updateShow({
          headers: action.kind === "restore" ? undoHeaders() : {},
          data:
            action.kind === "restore" || action.kind === "refresh"
              ? { tmdbId, action }
              : { tmdbId, edit: action, revision, batch },
        });
        if (result && "conflict" in result) {
          await refreshChapter(router);
          throw new Error("This show changed. Review the updated guide and try again.");
        }
        if (result && ("undo" in result || ("undoToken" in result && result.undoToken)))
          return { ...result, refresh: refreshChapter(router, { sync: true }) };
        if (action.kind === "remove" && router.history.location.state.__TSR_key === origin)
          await router.navigate({ to: "/library", replace: true });
        else await refreshChapter(router);
        return result;
      }}
    />
  );
}
