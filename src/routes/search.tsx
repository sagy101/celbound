import { readSearchEdition } from "../features/search/search-edition-command";
import { useLayoutEffect, useRef } from "react";
import { refreshChapter } from "../ui/refresh-chapter";
import { useAddFeedback } from "../features/search/add-feedback";
import { readSearchDetails } from "../features/preview/command";
import { whereToWatch } from "../features/streaming/commands";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { SearchPage } from "../features/search/SearchPage";
import {
  addToLibrary,
  findShows,
  loadSearchTitles,
  reportSearchChoice,
  seasons,
} from "../features/show/commands";

const search = (query: string) => findShows({ data: query });
export const Route = createFileRoute("/search")({
  loader: () => loadSearchTitles(),
  component: SearchRoute,
});
function SearchRoute() {
  const router = useRouter();
  const notify = useAddFeedback();
  // Back restores the history key, but a new Search cannot own the old submission.
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { shows, catalog, editionEnabled } = Route.useLoaderData();
  return (
    <SearchPage
      read={readSearchDetails}
      readEdition={editionEnabled ? readSearchEdition : undefined}
      lookup={whereToWatch}
      shows={shows}
      catalogConfigured={catalog === "tmdb-configured"}
      search={search}
      onChoice={(data) => reportSearchChoice({ data })}
      preview={(tmdbId) => seasons({ data: tmdbId })}
      add={async (tmdbId, range) => {
        const origin = router.history.location.state.__TSR_key;
        const result = await addToLibrary({ data: { tmdbId, range } });
        const current = router.history.location.state;
        if (!mounted.current || current.__TSR_key !== origin) {
          // Settings covers this visit. Leave it open and show the receipt on return.
          if (mounted.current && origin && current.viewingSettings === origin)
            notify({ ...result, entry: origin });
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
