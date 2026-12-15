import { z } from "zod";
import { localList, metrics } from "./replay";
import { prepare, publicationTime, verify, type Frozen, type Snapshot } from "./snapshot";

const limit = 10;
const id = z.int().positive();
const instant = z.int().nonnegative().max(8_640_000_000_000_000);
const completion = z.strictObject({
  tmdbId: id,
  family: id,
  firstContactAt: instant,
  finishedAt: instant,
  source: z.literal("manual"),
  action: z.literal("episode"),
  seasonNumber: id,
  episodeNumber: id,
  undone: z.literal(false),
});
const evidence = z.strictObject({
  version: z.literal(1),
  sha256: z.hash("sha256"),
  catalog: z.enum(["historical", "reconstructed"]),
  asOf: instant,
  completions: z.array(completion),
});

function holdout(frozen: Frozen, source: object) {
  verify(frozen);
  const { sha256, asOf, catalog, completions } = evidence.parse(source);
  if (sha256 !== frozen.sha256) throw Error("Completion evidence does not match the catalog");
  const seen = new Set<number>();
  for (const entry of completions) {
    if (
      entry.firstContactAt > entry.finishedAt ||
      entry.finishedAt > asOf ||
      seen.has(entry.tmdbId)
    )
      throw Error("Invalid or repeated completion");
    seen.add(entry.tmdbId);
  }
  const selected = completions
    .toSorted((a, b) => b.finishedAt - a.finishedAt || a.tmdbId - b.tmdbId)
    .slice(0, limit);
  return { catalog, available: completions.length, selected };
}

// No dated family mapping means we cannot prove a training signal is independent.
// Context and recommendation flags have no family provenance in a V1 snapshot.
function training(s: Snapshot, held: Set<number>) {
  return prepare({
    ...s,
    context: {},
    events: s.events.filter((e) => e.family !== undefined && !held.has(e.family)),
    candidates: s.candidates.map((c) => ({ ...c, recommended: false, connection: "none" })),
  });
}

async function rank(cases: Snapshot[], target: z.infer<typeof completion>, held: Set<number>) {
  // Choose the edition before inspecting its candidates. Keep misses as misses.
  const index = cases.findLastIndex((row) => publicationTime(row) < target.firstContactAt);
  const s = cases[index];
  if (!s) return { retrieval: "noSnapshot", rank: null };
  // The latest edition alone can hide a prior removal and re-add.
  if (
    cases.some((row) => row.cutoff < target.firstContactAt && row.library.includes(target.tmdbId))
  )
    return { retrieval: "excluded", rank: null };
  // The editions are sorted by publication. Even identical catalogs can have
  // different training signals, so never let file order break a latest-time tie.
  const previous = cases[index - 1];
  if (previous && publicationTime(previous) === publicationTime(s))
    return { retrieval: "ambiguousSnapshot", rank: null };
  const candidate = s.candidates.find((c) => c.tmdbId === target.tmdbId);
  if (!candidate) return { retrieval: "missingCatalog", rank: null };
  const id = candidate.id;
  if (s.dismissed.includes(id)) return { retrieval: "excluded", rank: null };
  if (s.sequels.includes(id)) return { retrieval: "sequel", rank: null };
  if (s.stale.includes(id)) return { retrieval: "stale", rank: null };
  const profile = training(s, held);
  const picks = await localList(s, profile);
  return {
    retrieval: "eligible",
    pool: profile.eligible.length,
    shown: picks.length,
    hasProfile: Object.values(profile.weights).some((w) => w !== 0),
    rank: picks.indexOf(id) + 1,
  };
}

// This diagnostic scores the local six only. A completion is never a prospective start.
export async function finished(frozen: Frozen, source: object) {
  const { catalog, available, selected } = holdout(frozen, source);
  const held = new Set(selected.map((c) => c.family));
  const editions = frozen.cases.toSorted((a, b) => publicationTime(a) - publicationTime(b));
  const cases = await Promise.all(selected.map((c) => rank(editions, c, held)));
  const ranked = cases.filter((c) => c.rank !== null);
  const scores = (rows: typeof ranked) => metrics(rows.map((c) => [c.rank]));
  return {
    version: 1,
    study: "lastFinished",
    verdict: "inconclusive",
    exploratory: catalog === "reconstructed",
    apiCalls: 0,
    costUsd: 0,
    requested: limit,
    available,
    selected: selected.length,
    eligible: scores(ranked),
    withProfile: scores(ranked.filter((c) => c.hasProfile)),
    pools: {
      small: scores(ranked.filter((c) => c.pool <= 6)),
      large: scores(ranked.filter((c) => c.pool > 6)),
    },
    cases,
  };
}
