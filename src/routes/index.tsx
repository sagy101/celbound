import { undoHeaders } from "../features/show/undo-tab";
import { refreshChapter } from "../ui/refresh-chapter";
import { VisitNotice } from "../features/up-next/VisitNotice";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Home } from "../features/up-next/Home";
import { homeFeed, watch, undoHomeWatch } from "../features/up-next/commands";

export const Route = createFileRoute("/")({ loader: () => homeFeed(), component: HomeRoute });
function HomeRoute() {
  const router = useRouter();
  const feed = Route.useLoaderData();
  return (
    <>
      {feed.needsVisit && <VisitNotice feed={feed} />}
      <Home
        feed={feed}
        save={async (episodeId) => {
          // A Retry belongs to the card originally tapped, even after navigation.
          const entry = feed.queue.find(({ current }) => current.id === String(episodeId));
          if (!entry) throw Error("Missing watch target");
          const receipt = await watch({ data: { episodeId, expected: entry.expected } });
          const result =
            typeof receipt === "string" || receipt === null
              ? { undoToken: receipt, milestone: null }
              : receipt;
          if ("undoToken" in result && result.undoToken)
            return { ...result, refresh: refreshChapter(router, { sync: true }) };
          await refreshChapter(router);
          return result;
        }}
        restore={async (token) => {
          const result = await undoHomeWatch({ data: token, headers: undoHeaders() });
          return { ...result, refresh: refreshChapter(router, { sync: true }) };
        }}
      />
    </>
  );
}
