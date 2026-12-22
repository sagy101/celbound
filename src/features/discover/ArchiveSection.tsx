import { useEffect, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Icon } from "../../ui/primitives/icon";
import { usePickLimit } from "./use-pick-limit";
import { lineupChange } from "./lineup";
import type { DiscoverCard, DiscoverData } from "./types";
import "./archive.css";

type LoadArchive = () => Promise<DiscoverCard[]>;
type Result = DiscoverCard[] | "loading" | "failed";

// A late archive response must respect the issue already on screen, including
// filtered Upcoming titles and cards that have since been dismissed.
function distinct(cards: DiscoverCard[], data: DiscoverData) {
  const reserved = [
    ...data.sequels,
    ...data.picks,
    ...(data.categoryPicks ?? []),
    ...data.upcoming,
  ];
  const ids = new Set(reserved.map((item) => item.id));
  const series = new Set(reserved.map((item) => item.tmdbId));
  return cards.filter(({ id, tmdbId, inLibrary }) => {
    if (inLibrary || ids.has(id) || series.has(tmdbId)) return false;
    ids.add(id);
    series.add(tmdbId);
    return true;
  });
}

// Printing above an Upcoming reader can move the active title by several
// screens. Only compensate for the shift the browser did not already anchor.
function publish(update: () => void) {
  const upcoming = document.getElementById("discover-upcoming")?.closest("section");
  const before = upcoming?.getBoundingClientRect().top;
  const focused = document.activeElement;
  if (
    !upcoming ||
    before === undefined ||
    !window.scrollY ||
    (focused?.id === "discover-archive" && focused.getBoundingClientRect().bottom > 0) ||
    (before > innerHeight / 2 && !upcoming.contains(focused))
  ) {
    update();
    return;
  }
  flushSync(update);
  window.scrollBy({ top: upcoming.getBoundingClientRect().top - before, behavior: "instant" });
}

export function useArchive(
  load: LoadArchive | undefined,
  data: DiscoverData,
  initial?: DiscoverCard[] | null,
) {
  // History restores the scroll offset on the first render, before effects run.
  const [result, setResult] = useState<Result>(initial ?? "loading");
  const [attempt, setAttempt] = useState(0);
  const { limit, more } = usePickLimit("archive");
  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    const { signal } = controller;
    function finish(value: Result) {
      if (signal.aborted) return;
      const print = () => {
        publish(() => {
          setResult(value);
        });
      };
      // Back restores the pre-story scroll offset. Insert the new section
      // only after the browser has restored the reader's place.
      const story = document.querySelector("dialog.story[open]");
      if (story) story.addEventListener("close", print, { once: true, signal });
      else print();
    }
    void load().then(finish, () => {
      finish("failed");
    });
    return () => {
      controller.abort();
    };
  }, [load, attempt]);
  return {
    issue: load && Array.isArray(result) ? result[0]?.archiveIssue : undefined,
    all: load && Array.isArray(result) ? distinct(result, data) : [],
    status: Array.isArray(result) ? ("ready" as const) : result,
    limit,
    more,
    retry() {
      setResult("loading");
      setAttempt((count) => count + 1);
    },
  };
}

export function ArchiveSection({
  archive,
  visible,
  hasEarlier,
  children,
}: {
  archive: ReturnType<typeof useArchive>;
  visible: DiscoverCard[];
  hasEarlier: boolean;
  children: ReactNode;
}) {
  const next = visible[archive.limit];
  return (
    <section className="discover-archive" aria-labelledby="discover-archive">
      <header>
        <h2 id="discover-archive" tabIndex={-1}>
          From the archives
        </h2>
      </header>
      {archive.status === "loading" ? (
        <p className="discover-empty" role="status">
          Finding earlier releases…
        </p>
      ) : archive.status === "failed" ? (
        <div className="discover-empty">
          <p role="alert">Earlier releases could not load.</p>
          <button
            type="button"
            className="paper-button discover-more"
            onClick={() => {
              document.getElementById("discover-archive")?.focus();
              archive.retry();
            }}
          >
            Retry archive
          </button>
        </div>
      ) : visible.length ? (
        <div className="discover-grid">{children}</div>
      ) : (
        <p role="status" className="discover-empty">
          {hasEarlier
            ? "Earlier picks are shown above."
            : archive.all.length
              ? "No more archive picks."
              : "No earlier matches found."}
        </p>
      )}
      {next && (
        <button
          type="button"
          className="paper-button discover-more"
          onClick={(event) => {
            const reprint = lineupChange(event.currentTarget, "more");
            flushSync(archive.more);
            document.getElementById("pick-" + String(next.id))?.focus();
            reprint?.();
          }}
        >
          Show more archive picks <Icon name="next" />
        </button>
      )}
    </section>
  );
}
