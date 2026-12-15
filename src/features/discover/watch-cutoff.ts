import { sql } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { animeByIds } from "../../integrations/anilist/client";
import type { Anime } from "../../integrations/anilist/media";
import { loadIdMap, type TvMapping } from "../../integrations/idmap/client";
import { listLibrary } from "../show/library";
import type { LibraryShow } from "../show/types";
import { watchedSeeds } from "./library-taste";

type Mapping = Map<number, TvMapping>;
interface Evidence {
  library: LibraryShow[];
  mapping: Mapping;
  seeds: Anime[];
  related: Anime[];
}

export function watchVersion() {
  const today = new Date().toISOString().slice(0, 10);
  const { version } = getDatabase().get<{ version: string }>(
    sql`SELECT total_changes() || '/' || data_version || '/' || ${today} AS version
          FROM pragma_data_version`,
  );
  return version;
}

// A release can switch between watched and sequel while either page is loading.
// Reuse the same catalog rows for both roles, including across the archive draw.
export function watchCutoff(seasonal?: Anime[]) {
  const listed = new Set(seasonal?.map((a) => a.id));
  const requested = new Set<number>();
  const loaded: Anime[] = [];
  const db = getDatabase();
  let prior: { version: string; library: LibraryShow[] } | undefined;

  // One draw only. total_changes covers this connection, data_version covers
  // other writers and the UTC date determines which episodes count as aired.
  function currentLibrary() {
    const version = watchVersion();
    if (prior?.version !== version) prior = { version, library: listLibrary() };
    return prior.library;
  }

  return async function atCutoff<T>(use: (e: Evidence) => T): Promise<T> {
    // Allow a seed page and a sequel page, then one more pair for concurrent edits.
    for (let round = 0; ; round++) {
      const mapping = await loadIdMap();
      const result = db.transaction(
        () => {
          const library = currentLibrary();
          const reached = new Set(watchedSeeds(library, mapping));
          const seeds = loaded.filter((a) => reached.has(a.id));
          const sequels = new Set(
            seasonal
              ? seeds
                  .flatMap((a) => a.sequelIds)
                  .filter((id) => mapping.has(id) && !listed.has(id) && !reached.has(id))
              : [],
          );
          const missing = [...reached, ...sequels].filter((id) => !requested.has(id));
          if (missing.length) return { missing };
          const related = loaded.filter((a) => sequels.has(a.id));
          return { value: use({ library, mapping, seeds, related }) };
        },
        { behavior: "immediate" },
      );
      if ("value" in result) return result.value;
      if (round === 4) throw new Error("The library changed during Discover. Try again.");
      // AniList can omit an ID. Do not keep asking for a missing release.
      const page = await animeByIds(result.missing);
      const batch = new Set(result.missing);
      for (const id of batch) requested.add(id);
      loaded.push(...page.filter((a) => batch.has(a.id)));
      // A late earlier season must not change which shared trait or source wins.
      loaded.sort((a, b) => a.id - b.id);
    }
  };
}
