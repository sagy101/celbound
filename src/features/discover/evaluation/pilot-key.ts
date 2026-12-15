import { isDeepStrictEqual } from "node:util";
import { selection } from "./simultaneous-selection";
import type { comparisonBallots } from "./inputs";
import type { RankingInput } from "../../../integrations/anthropic/client";
import { digest, publicationTime, publishable, type Frozen, type Snapshot } from "./snapshot";

// The same anonymous traits can represent different shows. Group release aliases
// by the series a viewer would actually add, retaining the exact ballot order.
export function pilotKey(s: Snapshot, slots: readonly number[], input: RankingInput): string {
  const series = new Map(s.candidates.map((c) => [c.id, c.tmdbId]));
  const titles = slots.map((id) => {
    const title = series.get(id);
    if (title == null) throw Error("Missing pilot slot identity");
    return title;
  });
  return digest({ input, titles });
}

type Ballots = Awaited<ReturnType<typeof comparisonBallots>>;

export function pilotEditions(frozen: Frozen, ballots: Ballots) {
  return ballots.map(({ index, input, variants, metadata, taste }) => {
    const s = frozen.cases[index];
    const slots = frozen.slots[index];
    if (!s || !slots) throw Error("Missing pilot ballot");
    // Only materialize the richer evidence for simultaneous publications.
    return {
      snapshot: s,
      slots,
      key: pilotKey(s, slots, input),
      evidence: () => ({ variants, metadata, taste: taste() }),
    };
  });
}

// A ballot predates final exclusions. Even an off-ballot title can supply
// a qualifying start, so simultaneous copies must agree on the entire pool.
function availableSeries(snapshot: Snapshot) {
  return new Set(publishable(snapshot).map((c) => c.tmdbId));
}

type Edition = ReturnType<typeof pilotEditions>[number];

export function checkPublications(editions: readonly Edition[], cases: readonly Snapshot[] = []) {
  const published = new Map<number, Edition>();
  for (const edition of editions) {
    const at = publicationTime(edition.snapshot);
    const prior = published.get(at);
    if (
      prior &&
      (prior.key !== edition.key ||
        !isDeepStrictEqual(prior.evidence(), edition.evidence()) ||
        !isDeepStrictEqual(selection(prior.snapshot), selection(edition.snapshot)))
    )
      throw Error("Different eligible editions have the same publication time");
    published.set(at, edition);
  }
  // Even a skipped case can receive a start in replay. A tie with an eligible
  // edition for the same show would let file order decide the paired sample.
  const eligible = new Set(editions.map(({ snapshot }) => snapshot.caseId));
  const skipped = new Map<number, Set<number>>();
  for (const snapshot of cases) {
    if (eligible.has(snapshot.caseId)) continue;
    const at = publicationTime(snapshot);
    const prior = published.get(at);
    const titles = prior && availableSeries(prior.snapshot);
    const seen = skipped.get(at) ?? new Set<number>();
    for (const { tmdbId } of publishable(snapshot)) {
      if (tmdbId === null) continue;
      if (titles?.has(tmdbId))
        throw Error("A skipped and eligible edition share a title and publication time");
      // Local-only scores can also change with the order of two skipped cases.
      if (seen.has(tmdbId)) throw Error("Skipped editions share a title and publication time");
      seen.add(tmdbId);
    }
    skipped.set(at, seen);
  }
}

// Reject contradictory release mappings before spending on a pilot that could
// fail both first-start attribution and the later development/confirmation split.
export function checkIdentities(
  cases: readonly Snapshot[],
  assignments?: ReadonlyMap<number, number>,
) {
  const series = new Map<number, number>();
  const families = new Map<number, number>();
  function bind(map: Map<number, number>, key: number, value: number) {
    if (map.has(key) && map.get(key) !== value) throw Error("Conflicting split identities");
    map.set(key, value);
  }
  for (const edition of cases) {
    for (const { id, tmdbId } of edition.candidates) {
      if (tmdbId === null) continue;
      bind(series, id, tmdbId);
      const family = assignments?.get(id);
      if (family !== undefined) bind(families, tmdbId, family);
    }
  }
}

export function requirePilotCases(frozen: Frozen, ballots: Ballots) {
  if (frozen.cases.length > 5 || ballots.length !== frozen.cases.length)
    throw Error("The adaptive pilot requires one to five eligible snapshots");
  const editions = pilotEditions(frozen, ballots);
  if (new Set(editions.map((edition) => edition.key)).size !== ballots.length)
    throw Error("The adaptive pilot requires distinct editions");
  checkPublications(editions);
  checkIdentities(frozen.cases);
}
