import { refreshChapter } from "../ui/refresh-chapter";
import { useAddFeedback } from "../features/search/add-feedback";
import { readSearchDetails } from "../features/preview/command";
import { whereToWatch } from "../features/streaming/commands";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { SearchPage } from "../features/search/SearchPage";
import { addToLibrary, findShows, loadSearchTitles, seasons } from "../features/show/commands";

const search = (query: string) => findShows({ data: query });
export const Route = createFileRoute("/search")({
  loader: () => loadSearchTitles(),
  component: SearchRoute,
});
function SearchRoute() {
  const router = useRouter();
  const notify = useAddFeedback();
  const { shows, catalog } = Route.useLoaderData();
  return (
    <SearchPage
      read={readSearchDetails}
      lookup={whereToWatch}
      shows={shows}
      catalogConfigured={catalog === "tmdb-configured"}
      search={search}
      preview={(tmdbId) => seasons({ data: tmdbId })}
      add={async (tmdbId, range) => {
        const origin = router.history.location.state.__TSR_key;
        const result = await addToLibrary({ data: { tmdbId, range } });
        const current = router.history.location.state;
        if (current.__TSR_key !== origin) {
          // Settings covers this visit. Leave it open and show the receipt on return.
          if (origin && current.viewingSettings === origin) notify({ ...result, entry: origin });
          await refreshChapter(router);
          return "stayed";
        }
        await router.navigate({ to: "/show/$tmdbId", params: { tmdbId: String(tmdbId) } });
        const { pathname, state } = router.history.location;
        if (pathname !== "/show/" + String(tmdbId)) return "stayed";
        notify({ ...result, entry: state.__TSR_key ?? pathname });
        return "opened";
      }}
    />
  );
}
