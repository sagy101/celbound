import { isDeepStrictEqual } from "node:util";
import { selection } from "./simultaneous-selection";
import {
  activeSignal,
  publicationTime,
  publishable,
  selectionPool,
  type Snapshot,
} from "./snapshot";

export function coldProfile(s: Snapshot) {
  return !s.events.some(activeSignal) && !Object.values(s.context ?? {}).some(Boolean);
}

interface Policy {
  lists: number[][];
}

function evidence(s: Snapshot, index: number, policies: Policy[]) {
  const series = new Map(selectionPool(s).map((c) => [c.id, c.tmdbId]));
  return {
    cold: coldProfile(s),
    pool: selection(s).pool,
    // Release IDs can change a tie-break even when all the ratings agree.
    ranks: policies.map(({ lists }) => lists[index]?.map((id) => series.get(id))),
  };
}

// The last eligible copy receives a start. Only editions competing for the
// same start at the same publication time must agree across all five policies.
export function checkAudiencePublications(cases: Snapshot[], policies: Policy[]) {
  const seen = new Map<string, { snapshot: Snapshot; index: number }>();
  for (const [index, snapshot] of cases.entries()) {
    for (const title of publishable(snapshot)) {
      const key = String(publicationTime(snapshot)) + "/" + String(title.tmdbId);
      const prior = seen.get(key);
      if (!prior) {
        seen.set(key, { snapshot, index });
        continue;
      }
      if (
        !isDeepStrictEqual(
          evidence(snapshot, index, policies),
          evidence(prior.snapshot, prior.index, policies),
        )
      )
        throw Error("Different audience editions share a title and publication time");
      // Matching pools include exactly the same publishable series.
      break;
    }
  }
}
