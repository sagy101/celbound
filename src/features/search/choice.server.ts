import { issueInteractionGrants, recordInteraction } from "../research/grant.server";
import type { SearchChoice, SearchResult } from "./choice";

function purpose(surface: SearchChoice["surface"], tmdbId: number, guide: boolean) {
  return "search/" + surface + "/" + String(tmdbId) + (guide ? "/guide" : "/candidate");
}

export function searchGrants<T extends { tmdbId: number; inLibrary?: boolean }>(
  rows: T[],
  surface: SearchChoice["surface"],
  expected: string | null,
): SearchResult<T>[] {
  const issue = issueInteractionGrants(expected);
  if (!issue) return rows;
  return rows.map((row) => ({
    ...row,
    searchGrant: issue(
      purpose(surface, row.tmdbId, surface === "library" || row.inLibrary === true),
    ),
  }));
}

// The browser sees the final rank after the library and catalog lists merge.
export function recordSearchChoice({ grant, tmdbId, rank, surface, selection }: SearchChoice) {
  recordInteraction(grant, purpose(surface, tmdbId, selection === "guide"), () => ({
    kind: "search",
    tmdbId,
    rank,
    surface,
    selection,
  }));
}
