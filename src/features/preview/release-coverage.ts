import { z } from "zod";
import { parseLineup } from "../../integrations/anilist/client";
import { inspectIdMap } from "../../integrations/idmap/client";
import { matchRating, ratingDetails, type Release } from "../../integrations/mal/client";
import { releaseMatch } from "./release";

const responseBody = z.json();
const batch = z.strictObject({
  pages: z.array(responseBody).min(1),
  mapping: z.array(z.json()),
  observations: z.array(z.strictObject({ requested: z.int().positive(), response: responseBody })),
});

// The app's seasonal query limits each page to 50 non-adult anime. An
// operator capture can include extra evidence that parseLineup would strip.
const seasonalPage = z.object({
  pageInfo: z.object({ currentPage: z.int().nullish() }).optional(),
  media: z
    .array(z.object({ type: z.literal("ANIME").nullish(), isAdult: z.literal(false).nullish() }))
    .max(50),
});
const capture = z.object({
  errors: z.array(z.json()).max(0).optional(),
  data: z.object({ Page: seasonalPage }),
});

function readSeasonalPage(page: z.infer<typeof responseBody>, position: number, pageCount: number) {
  const evidence = capture.safeParse(page);
  if (!evidence.success) throw Error("Inconsistent seasonal query");
  const ordinal = evidence.data.data.Page.pageInfo?.currentPage;
  const { pageInfo, media } = parseLineup(page);
  const more = position < pageCount;
  if (
    (ordinal != null && ordinal !== position) ||
    pageInfo?.hasNextPage !== more ||
    (more && media.length === 0)
  ) {
    throw Error("Inconsistent seasonal pagination");
  }
  return media;
}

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
    const media = readSeasonalPage(page, i + 1, pages.length);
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
