import { z } from "zod";
import { parseLineup } from "../../integrations/anilist/client";
import { inspectIdMap } from "../../integrations/idmap/client";
import { matchRating, ratingDetails, type Release } from "../../integrations/mal/client";
import { releaseMatch } from "./release";

const responseBody = z.json();
const batch = z.strictObject({
  pages: z.array(z.json()).min(1),
  mapping: z.array(z.json()),
  observations: z.array(z.strictObject({ requested: z.int().positive(), response: responseBody })),
});

function outcome(release: Release, response: z.infer<typeof responseBody> | undefined) {
  if (response === undefined) return "unobserved";
  if (response === null) return "unavailable";
  const parsed = ratingDetails.safeParse(response);
  if (!parsed.success) return "invalid";
  const rating = matchRating(release, parsed.data);
  return typeof rating === "string" ? rating : "verified";
}

// One operator-supplied season. Print only totals and never fetch or cache any ratings.
export function releaseCoverage(input: string) {
  const { pages, mapping, observations } = batch.parse(JSON.parse(input));
  const index = inspectIdMap(mapping);
  const byId = new Map(observations.map((row) => [row.requested, row.response]));
  if (byId.size !== observations.length) throw Error("Repeated rating observation");
  const ratings = {
    unobserved: 0,
    unavailable: 0,
    invalid: 0,
    mismatch: 0,
    unscored: 0,
    verified: 0,
  };
  const counts = { releases: 0, missing: 0, conflict: 0, candidates: 0, ratings };
  const seen = new Set<number>();
  for (const [i, page] of pages.entries()) {
    z.object({ errors: z.array(z.json()).max(0).optional() }).parse(page);
    const { pageInfo, media } = parseLineup(page);
    const more = i < pages.length - 1;
    if (pageInfo?.hasNextPage !== more || (more && media.length === 0)) {
      throw Error("Inconsistent seasonal pagination");
    }
    for (const anime of media) {
      if (seen.has(anime.id)) throw Error("Repeated seasonal release");
      seen.add(anime.id);
      counts.releases++;
      if (index.conflictingTv.has(anime.id)) {
        counts.conflict++;
        continue;
      }
      const match = releaseMatch(anime, index.mapping.get(anime.id));
      if (match.kind !== "candidate") {
        counts[match.kind]++;
        continue;
      }
      counts.candidates++;
      const id = match.release.id;
      ratings[outcome(match.release, byId.get(id))]++;
      byId.delete(id);
    }
  }
  if (byId.size) throw Error("Observation outside candidate set");
  return counts;
}
