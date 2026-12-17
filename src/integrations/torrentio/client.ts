import { z } from "zod";
import { matchesEpisode } from "../../domain/playback/identity";
import { distinctFiles } from "../../domain/playback/selection";
import { readBoundedJson } from "../../lib/bounded-json";
import type { PlaybackTarget, VideoCandidate } from "../../lib/cinema";
import { getPlaybackSeries } from "../tmdb/client";

const text = z
  .string()
  .max(2048)
  .regex(/^[^<>]*$/);
const stream = z.strictObject({
  name: text.optional(),
  title: text.optional(),
  description: text.optional(),
  infoHash: z
    .string()
    .regex(/^[a-f0-9]{40}$/i)
    .toLowerCase(),
  fileIdx: z.int().nonnegative(),
  sources: z.array(text).max(100).optional(),
  behaviorHints: z.strictObject({
    filename: z.string().min(1).max(255),
    bingeGroup: text.optional(),
    videoSize: z.int().positive().optional(),
    videoHash: text.optional(),
  }),
});
const responseSchema = z.object({ streams: z.array(stream.nullable().catch(null)).max(500) });

type Discovery =
  | { status: "matches"; candidates: VideoCandidate[] }
  | { status: "unmapped" | "empty" | "unavailable" | "cancelled" };

function consistent(item: z.infer<typeof stream>, target: PlaybackTarget) {
  const labels = [item.title, item.description, item.name].join(" ");
  if (/\b(?:cour|part|special|trailer|sample|ova|\d{1,2}x\d+)\b/i.test(labels)) return false;
  if (/s\d+e\d+(?:e\d|\s*[-+]\s*e?\d{1,4}\b)/i.test(labels)) return false;
  for (const code of labels.matchAll(/\b(?:season|s)[ ._-]*(\d+)(?:e(\d+))?/gi)) {
    if (Number(code[1]) !== target.season || (code[2] && Number(code[2]) !== target.episode))
      return false;
  }
  for (const code of labels.matchAll(/\b(?:episode|ep|e)[ ._-]*(\d+)/gi)) {
    if (Number(code[1]) !== target.episode) return false;
  }
  return true;
}

function files(items: z.infer<typeof responseSchema>["streams"], target: PlaybackTarget) {
  return distinctFiles(
    items.flatMap((item) => {
      if (!item || !consistent(item, target)) return [];
      const { filename, videoSize } = item.behaviorHints;
      // No dated swarm measurements in the stream contract. Never treat a
      // display label, HTTP response date or cached status as current health.
      const candidate: VideoCandidate = {
        hash: item.infoHash,
        fileIndex: item.fileIdx,
        filename,
        bytes: videoSize ?? null,
        seeders: null,
        observedAt: null,
      };
      return [{ candidate, ready: false }];
    }),
  );
}

// Server-only lookup after a deliberate request. These are index hints, never
// proof of rights, readiness, or instructions to fetch a supplied URL.
export async function discoverEpisode(
  target: PlaybackTarget,
  signal?: AbortSignal,
): Promise<Discovery> {
  if (
    ![target.showId, target.episodeId, target.season, target.episode].every(
      (n) => Number.isSafeInteger(n) && n > 0,
    )
  )
    return { status: "unmapped" };
  const deadline = AbortSignal.timeout(15_000);
  const lookup = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    const series = await getPlaybackSeries(target, lookup);
    lookup.throwIfAborted();
    if (!series) return { status: "unmapped" };
    const id = [series.imdb, target.season, target.episode].join(":");
    const response = await fetch("https://torrentio.strem.fun/stream/series/" + id + ".json", {
      headers: { Accept: "application/json" },
      redirect: "error",
      credentials: "omit",
      signal: lookup,
    });
    const { streams } = await readBoundedJson(response, responseSchema);
    lookup.throwIfAborted();
    const candidates = files(streams, target)
      .map(({ candidate }) => candidate)
      .filter((file) => matchesEpisode(file.filename, series, target));
    return candidates.length ? { status: "matches", candidates } : { status: "empty" };
  } catch {
    // Provider exceptions can contain arbitrary response bodies and headers.
    return { status: signal?.aborted ? "cancelled" : "unavailable" };
  }
}
