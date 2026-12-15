import { undoHeaders } from "../features/show/undo-tab";
import { refreshChapter } from "../ui/refresh-chapter";
import { undoHomeWatch } from "../features/up-next/commands";
import { useDeferredValue } from "react";
import {
  createFileRoute,
  useRouter,
  useHydrated,
  useElementScrollRestoration,
} from "@tanstack/react-router";
import { Library } from "../features/library/Library";
import { changeSpineEpisode } from "../features/show/commands";
import { readShelf } from "../features/library/shelf-reader";

export const Route = createFileRoute("/library")({
  loader: readShelf,
  component: LibraryRoute,
});
function LibraryRoute() {
  const router = useRouter();
  // Only a new client visit can start at the top. Back needs all the rows
  // for scroll restoration and hydration must match the complete server list.
  const hydrated = useHydrated();
  const position = useElementScrollRestoration({ getElement: () => window });
  const complete = useDeferredValue(true, !hydrated || !!position);
  return (
    <Library
      opening={!complete}
      shows={Route.useLoaderData()}
      actions={{
        save: (data) => changeSpineEpisode({ data }),
        restore: (data) => undoHomeWatch({ data, headers: undoHeaders() }),
        // Restore keyboard focus only once Recent activity has reordered the shelf.
        refresh: () => refreshChapter(router, { sync: true }),
      }}
    />
  );
}
