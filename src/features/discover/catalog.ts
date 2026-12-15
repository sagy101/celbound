import {
  aniListEnabled,
  calendarSeasons,
  requireAniList,
  seasonalLineup,
} from "../../integrations/anilist/client";
import { loadIdMap } from "../../integrations/idmap/client";

export function publicCatalog([season, next]: ReturnType<typeof calendarSeasons>) {
  requireAniList();
  return Promise.all([loadIdMap(), seasonalLineup(season), seasonalLineup(next)]);
}

let lastAttempt: { quarter: string; retryAfter: number } | undefined;

// Only anonymous metadata can be fetched before the reader opens Discover.
// The provider caches share pending reads. A deliberate visit bypasses this backoff.
export function warmCatalog() {
  if (!aniListEnabled()) return;
  const now = new Date();
  const seasons = calendarSeasons(now);
  const quarter = seasons[0].name + String(seasons[0].year);
  if (lastAttempt?.quarter === quarter && lastAttempt.retryAfter > now.getTime()) return;
  lastAttempt = { quarter, retryAfter: now.getTime() + 60_000 };
  void publicCatalog(seasons).catch(() => {
    console.warn("Public catalog preparation failed. Discover will retry when opened.");
  });
}
