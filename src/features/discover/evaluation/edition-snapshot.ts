import type { Features, Profile } from "../../../domain/taste/profile";
import { scoreObservedAt } from "../../../integrations/anilist/client";
import type { Anime } from "../../../integrations/anilist/media";
import type { TvMapping } from "../../../integrations/idmap/client";
import type { Candidate } from "../../../domain/recommend/rank";
import type { RankingInput } from "../../../integrations/anthropic/client";
import type { EditionEvidence } from "../edition";
import { selectSeason } from "../season-selection";
import { readEventFamilies } from "./event-families";
import { activeSignal, digest, freeze, prepare, type Snapshot } from "./snapshot";
import { pilotKey } from "./pilot-key";
import { publicationSignature } from "./publication-signature";
import { storePilot, withholdPilot } from "./pilot-store";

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

interface Publication extends EditionEvidence {
  publishedAt: number;
  catalog: Anime[];
  mapping: Map<number, TvMapping>;
  library: number[];
  stale: number[];
  profile: Profile;
  context: Features;
  weights: Features;
}

// Preserve source order. When several listings resolve to one series, use
// the release actually offered, even when an earlier alias was dismissed.
function snapshot(p: Publication, families: Families): Snapshot {
  const offered = new Map(p.pool.map((c) => [p.mapping.get(c.id)?.tmdbId, c.id]));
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
    const connection = p.connections.get(id) ?? "none";
    return [
      {
        id,
        tmdbId,
        genres,
        features,
        quality,
        anilistAt: scoreObservedAt(anime),
        popularity,
        connection,
        recommended: connection !== "none",
      },
    ];
  });
  return {
    caseId: p.profile.at,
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

// Use the actual selector without any transport. A floating point tie after Undo
// can change a slot or the final preference even if the weights are almost equal.
async function ballot(pool: Candidate[], weights: Features) {
  let request: { input: RankingInput; slots: readonly number[] } | undefined;
  const local = await selectSeason(pool, weights, (input, slots) => {
    request = { input, slots };
    return Promise.resolve("local");
  });
  return { request, picks: local.picks.map((c) => c.id) };
}

export async function captureEdition(
  directory: string,
  publication: Publication,
  familiesPath?: string,
) {
  try {
    const live = await ballot(publication.pool, publication.weights);
    if (!live.request) return;
    const families = readEventFamilies(familiesPath, publication.profile.at, publication.mapping);
    const saved = freeze([snapshot(publication, families)]);
    const first = saved.cases[0];
    if (!first) throw Error("Missing pilot case");
    const prepared = prepare(first);
    const replay = await ballot(prepared.eligible, prepared.weights);
    if (
      digest(live) !== digest(replay) ||
      digest(publication.pool.map((c) => c.id)) !== digest(prepared.eligible.map((c) => c.id))
    )
      throw Error("Cannot reproduce the ranking");
    const key = pilotKey(first, live.request.slots, live.request.input);
    // Include aliases removed when selecting one representative per series.
    const mappings = new Map<number, number>();
    for (const { id } of publication.catalog) {
      const mapping = publication.mapping.get(id);
      if (mapping) mappings.set(id, mapping.tmdbId);
    }
    storePilot(directory, {
      key,
      saved,
      mappings,
      ...(families && { familiesHash: families.hash }),
      signature: publicationSignature(key, first, live.request.input, prepared),
    });
  } catch {
    // Failure must never block browsing or log private evidence.
    try {
      withholdPilot(directory, publication.publishedAt);
    } catch {
      console.warn("Cannot record pilot interruption. Review the private export.");
    }
    console.warn("Discover pilot snapshot unavailable");
  }
}
