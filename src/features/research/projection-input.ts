import { isDeepStrictEqual } from "node:util";
import { choosePicks } from "../../domain/recommend/rank";
import { comparisonBallots } from "../discover/evaluation/inputs";
import { pilotKey } from "../discover/evaluation/pilot-key";
import { publicationSignature } from "../discover/evaluation/publication-signature";
import { digest, freeze, prepare } from "../discover/evaluation/snapshot";
import type { ProviderEvent } from "./provider-event";
import type { RankingEvent } from "./ranking-event";
import type { ReplayEvent } from "./replay-event";

type Catalog = Extract<ProviderEvent, { provider: "anilist" }>;

function same(actual: object, expected: object) {
  if (!isDeepStrictEqual(actual, expected)) throw Error("Inconsistent publication inputs");
}

export function checkedCatalog(ranking: RankingEvent, provider: Catalog) {
  const ids = ranking.catalog.map((c) => c.animeId);
  if (
    provider.omitted ||
    provider.observedAt !== ranking.cutoff ||
    new Set(ids).size !== ids.length
  )
    throw Error("Incomplete publication catalog");
  same(
    ids,
    provider.candidates.map((c) => c.animeId),
  );
  const current = ranking.catalog.filter((c) => c.excluded !== "changed");
  same(
    ranking.pool,
    current.filter((c) => c.excluded === null).map((c) => c.animeId),
  );
  return current;
}

function checkCandidates(
  ranking: RankingEvent,
  provider: Catalog,
  replay: ReplayEvent,
  current: RankingEvent["catalog"],
) {
  same(
    replay.mapping,
    current.flatMap((c) => (c.tmdbId === null ? [] : [[c.animeId, c.tmdbId]])),
  );
  const metadata = new Map(provider.candidates.map((c) => [c.animeId, c]));
  // Preserve the offered alias. The other aliases still bind identities across publications.
  const offered = new Set(
    current.filter((c) => ranking.pool.includes(c.animeId)).map((c) => c.tmdbId),
  );
  const seen = new Set<number>();
  const retained = current.filter((c) => {
    if (c.tmdbId === null) return true;
    if (seen.has(c.tmdbId) || (offered.has(c.tmdbId) && !ranking.pool.includes(c.animeId)))
      return false;
    seen.add(c.tmdbId);
    return true;
  });
  same(
    replay.snapshot.candidates.map((c) => c.id),
    retained.map((c) => c.animeId),
  );
  for (const [i, c] of replay.snapshot.candidates.entries()) {
    const source = metadata.get(c.id),
      row = retained[i];
    if (
      !source ||
      row?.tmdbId !== c.tmdbId ||
      row.connection !== c.connection ||
      c.quality !== (source.score ?? 0) ||
      c.popularity !== source.popularity ||
      (source.score !== null && (c.anilistAt ?? null) !== source.scoreObservedAt)
    )
      throw Error("Candidate drift");
  }
}

export async function reproduce(
  ranking: RankingEvent,
  provider: Catalog,
  replay: ReplayEvent,
  current: RankingEvent["catalog"],
) {
  const { snapshot } = replay;
  if (
    (ranking.policy === 3) !== Boolean(snapshot.qualityPolicy) ||
    snapshot.cutoff !== ranking.cutoff ||
    snapshot.publishedAt !== ranking.publishedAt ||
    replay.edition !== ranking.edition
  )
    throw Error("Publication drift");
  checkCandidates(ranking, provider, replay, current);
  const saved = freeze([snapshot]);
  const prepared = prepare(snapshot);
  same(
    prepared.eligible.map((c) => c.id),
    ranking.pool,
  );
  same(snapshot.stale, ranking.stale);
  same(prepared.slots, ranking.slots);
  same(prepared.slots, replay.slots);
  const local = choosePicks(prepared.eligible, prepared.weights).map((p) => p.id);
  same(local, ranking.local);
  same(local, replay.local);
  const [ballot] = await comparisonBallots(saved);
  if (
    !ballot ||
    digest(ballot.input) !== replay.input ||
    pilotKey(snapshot, prepared.slots, ballot.input) !== replay.edition ||
    publicationSignature(replay.edition, snapshot, ballot.input, prepared) !== replay.signature
  )
    throw Error("Cannot reproduce deployed input");
  return saved;
}
