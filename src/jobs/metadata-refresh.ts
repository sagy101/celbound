import { and, asc, inArray, lte, notInArray, or } from "drizzle-orm";
import { getDatabase } from "../db/client";
import { shows } from "../db/schema";
import { refreshShow } from "../features/show/server";
import { tmdbConfigured } from "../integrations/tmdb/client";
import { withMetadataLock } from "./metadata-lock";
const day = 24 * 60 * 60 * 1000;
const finished = ["Ended", "Canceled"];
interface RefreshOptions {
  now?: () => number;
  refresh?: (tmdbId: number, checkOwnership: () => void) => Promise<void>;
}
async function refreshCatalogShow(tmdbId: number, checkOwnership: () => void) {
  await refreshShow(tmdbId, checkOwnership);
}
function dueShows(time: number) {
  const cutoff = (days: number) => new Date(time - days * day).toISOString();
  return getDatabase()
    .select({ id: shows.tmdbId })
    .from(shows)
    .where(
      or(
        and(inArray(shows.tmdbStatus, finished), lte(shows.refreshedAt, cutoff(7))),
        and(notInArray(shows.tmdbStatus, finished), lte(shows.refreshedAt, cutoff(1))),
      ),
    )
    .orderBy(asc(shows.tmdbId))
    .all();
}
export async function runMetadataRefresh({
  now = Date.now,
  refresh = refreshCatalogShow,
}: RefreshOptions = {}) {
  if (!tmdbConfigured()) return { status: "unconfigured" };
  return withMetadataLock(now, async (checkOwnership) => {
    const failures: Error[] = [];
    const failedIds: number[] = [];
    const due = dueShows(now());
    for (const { id } of due) {
      checkOwnership();
      try {
        await refresh(id, checkOwnership);
      } catch (error) {
        failedIds.push(id);
        failures.push(new Error("Show " + String(id), { cause: error }));
      }
    }
    checkOwnership();
    if (failures.length)
      throw new AggregateError(
        failures,
        "Metadata refresh failed for show IDs " + failedIds.join(", ") + ".",
      );
    return { status: "completed", refreshed: due.length };
  });
}
