import { matchesEdition } from "./edition-title";
import { z } from "zod";

export interface Release {
  id: number;
  title: string;
  originalTitle: string;
  date: string;
  mediaType: "tv" | "ona";
}
export interface Rating {
  id: number;
  mean: number;
  votes: number;
}
export const ratingDetails = z.object({
  id: z.int().positive(),
  title: z.string().trim().min(1),
  alternative_titles: z.object({ en: z.string().nullish(), ja: z.string().nullish() }).nullish(),
  synopsis: z.string().nullish().catch(null),
  start_date: z.iso.date(),
  media_type: z.enum(["tv", "ona", "special", "movie", "ova", "music", "tv_special"]),
  mean: z.number().min(1).max(10).nullish(),
  num_scoring_users: z.int().nonnegative().nullish(),
});
type RecordDetails = z.infer<typeof ratingDetails>;
export type RatingObservation = RecordDetails | "mismatch" | "unavailable";
const fields = "id,title,alternative_titles,media_type,start_date,mean,num_scoring_users";
const active = new Map<number, Promise<RecordDetails | null>>();
let retryAt = 0;
async function lookup(id: number, client: string, includeSynopsis: boolean) {
  const requested = includeSynopsis ? fields + ",synopsis" : fields;
  try {
    const res = await fetch(
      "https://api.myanimelist.net/v2/anime/" + String(id) + "?fields=" + requested,
      {
        method: "GET",
        redirect: "error",
        cache: "no-store",
        headers: { "X-MAL-CLIENT-ID": client, Accept: "application/json" },
        signal: AbortSignal.timeout(3000),
      },
    );
    if (res.status === 429) {
      const value = res.headers.get("Retry-After");
      const until =
        value && /^\d+$/.test(value) ? Date.now() + Number(value) * 1000 : Date.parse(value ?? "");
      retryAt = Math.max(retryAt, Date.now() + 60000, Number.isFinite(until) ? until : 0);
    }
    if (!res.ok) return null;
    const parsed = ratingDetails.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError || error instanceof DOMException)
      return null;
    throw error;
  }
}

// Configuring the server client ID requires prior operator approval of MAL's terms.
// Only the initiating lookup can contribute a new observation. Other readers
// can share the response for display, even if their consent interval differs.
export async function ratingFor(
  release: Release,
  observeWithSynopsis?: (item: RatingObservation) => void,
): Promise<Rating | null> {
  const client = process.env.MAL_CLIENT_ID?.trim();
  if (!client) return null;
  const id = release.id;
  let inflight = active.get(id);
  const initiated = !inflight;
  if (!inflight) {
    if (active.size >= 2 || Date.now() < retryAt) return null;
    inflight = lookup(id, client, !!observeWithSynopsis).finally(() => {
      active.delete(id);
    });
    active.set(id, inflight);
  }
  const item = await inflight;
  if (!item) {
    if (initiated) observeWithSynopsis?.("unavailable");
    return null;
  }
  const rating = matchRating(release, item);
  if (initiated) observeWithSynopsis?.(rating === "mismatch" ? "mismatch" : item);
  return typeof rating === "string" ? null : rating;
}

export function matchRating(
  release: Release,
  item: RecordDetails,
): Rating | "mismatch" | "unscored" {
  if (
    item.id !== release.id ||
    item.start_date !== release.date ||
    item.media_type !== release.mediaType
  )
    return "mismatch";
  if (
    !matchesEdition(
      [release.title, release.originalTitle],
      [item.title, item.alternative_titles?.en ?? ""],
      item.alternative_titles?.ja ?? "",
    )
  )
    return "mismatch";
  if (item.mean == null || !item.num_scoring_users) return "unscored";
  return { id: item.id, mean: item.mean, votes: item.num_scoring_users };
}
