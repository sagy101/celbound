import type { Features, Profile } from "../../../domain/taste/profile";
import { scoreObservedAt } from "../../../integrations/anilist/client";
import type { Anime } from "../../../integrations/anilist/media";
import type { TvMapping } from "../../../integrations/idmap/client";
import type { EditionEvidence } from "../edition";
import type { readEventFamilies } from "./event-families";
import { activeSignal, type Snapshot } from "./snapshot";

type Signal = Snapshot["events"][number];

type Families = ReturnType<typeof readEventFamilies>;

function observations(profile: Profile, families: Families) {
  return Object.values(profile.events).map((event, index): Signal => {
    const { at, features, weight, key } = event;
    const source = key.startsWith("library:vote:")
      ? "vote"
      : key.startsWith("library:")
        ? "manual"
        : key.startsWith("discover/dismiss/")
          ? "dismiss"
          : key.startsWith("discover/add/")
            ? "add"
            : null;
    if (!source) throw Error("Unknown source of taste evidence");
    const signal: Signal = { key: String(index), at, features, weight, source };
    // Resolve only reviewed groups while the original key is still in memory.
    if (families && activeSignal(signal)) {
      const family = families.family(key);
      if (family !== undefined) signal.family = family;
    }
    if (source === "manual" && weight >= 4) return { ...signal, manualKind: "finished" };
    if (source === "manual" && weight === -3) return { ...signal, manualKind: "early_drop" };
    return signal;
  });
}

export interface Publication extends EditionEvidence {
  publishedAt: number;
  catalog: Anime[];
  mapping: ReadonlyMap<number, TvMapping>;
  library: number[];
  stale: number[];
  profile: Profile;
  context: Features;
}

// Preserve source order. When several listings resolve to one series, use
// the release actually offered, even when an earlier alias was dismissed.
export function projectEdition(p: Publication, families?: Families): Snapshot {
  const offered = new Map(p.pool.map((c) => [p.mapping.get(c.id)?.tmdbId, c.id]));
  const ratings = new Map(
    p.pool.flatMap((c) => (c.rankingMal ? [[c.id, c.rankingMal] as const] : [])),
  );
  const seen = new Set<number>();
  const sequels: number[] = [];
  const candidates = p.catalog.flatMap<Snapshot["candidates"][number]>((anime) => {
    const { id, genres, features, quality, popularity } = anime;
    const tmdbId = p.mapping.get(id)?.tmdbId ?? null;
    if (tmdbId !== null) {
      if (seen.has(tmdbId) || (offered.has(tmdbId) && offered.get(tmdbId) !== id)) return [];
      seen.add(tmdbId);
      if (p.reserved.has(tmdbId)) sequels.push(id);
    }
    const mal = ratings.get(id);
    const connection = p.connections.get(id) ?? "none";
    return [
      {
        id,
        tmdbId,
        genres,
        features,
        quality,
        ...(mal && { mal }),
        anilistAt: scoreObservedAt(anime),
        popularity,
        connection,
        recommended: connection !== "none",
      },
    ];
  });
  return {
    caseId: p.profile.at,
    ...(ratings.size > 0 && { qualityPolicy: "mal-first-v1" }),
    cutoff: p.profile.at,
    publishedAt: p.publishedAt,
    candidates,
    events: observations(p.profile, families),
    context: p.context,
    library: p.library,
    dismissed: [...p.dismissed],
    sequels,
    stale: p.stale,
  };
}
