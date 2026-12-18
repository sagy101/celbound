import { z } from "zod";
import {
  describeCandidate,
  type SearchDiagnostics,
  type SearchReason,
} from "../../domain/playback/diagnostics";
import { episodeDecision } from "../../domain/playback/identity";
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
  fileIdx: z.int().min(0).max(499),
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
  const labels = [item.title, item.description, item.name].join(" ").replaceAll("_", " ");
  if (/\b(?:cour|part|special|trailer|sample|ova|\d{1,2}x\d+)\b/i.test(labels)) return false;
  const range = /(?:s\d+e|\b(?:episode|ep|e))[ .-]*\d+(?:e\d|\s*(?:[-+&/,~–—]|to|and)\s*e?\d+\b)/i;
  // A displayed file size can follow the episode code after a dash.
  const withoutSizes = labels.replace(/\b\d+(?:[.,]\d+)?\s*[kmgt]i?b\b/gi, " ");
  if (range.test(withoutSizes)) return false;
  for (const code of labels.matchAll(/\b(?:season|s)[ ._-]*(\d+)(?:e(\d+))?/gi)) {
    if (Number(code[1]) !== target.season || (code[2] && Number(code[2]) !== target.episode))
      return false;
  }
  for (const code of labels.matchAll(/\b(?:episode|ep|e)[ ._-]*(\d+)/gi)) {
    if (Number(code[1]) !== target.episode) return false;
  }
  return true;
}

// An index report is undated. Accept only a complete metadata line and
// withhold the report on any conflicting or malformed seeder label.
const reportLine =
  /^👤 (0|[1-9]\d*) 💾 ((?:0|[1-9]\d*)(?:\.\d+)?) [KMGT]i?B(?: ⚙️? [A-Za-z0-9._-]+)?$/u;
const packLabel =
  /📂|📁|\b(?:pack|batch|complete|collection)\b|\b(?:season|s)[ .-]*\d+\b(?![ .-]*(?:episode|ep|e)[ .-]*\d)/iu;

function reportedSeeders(item: z.infer<typeof stream>) {
  const labels = [item.title, item.description].join("\n");
  if (packLabel.test([labels, item.name].join("\n").replaceAll("_", " "))) return;
  let count: number | undefined;
  for (const line of labels.split(/\r?\n/u)) {
    if (!line.includes("👤")) continue;
    const match = reportLine.exec(line);
    if (!match) return;
    const size = Number(match[2]);
    if (!Number.isFinite(size) || size <= 0) return;
    const value = Number(match[1]);
    if (!Number.isSafeInteger(value) || (count !== undefined && count !== value)) return;
    count = value;
  }
  return count;
}

const key = (hash: string, index: number) => hash + ":" + String(index);

function files(items: z.infer<typeof responseSchema>["streams"], target: PlaybackTarget) {
  // A contradictory label disqualifies every hint for that file, even in a season pack.
  const conflicts = new Set<string>();
  const choices = distinctFiles(
    items.flatMap((item) => {
      if (!item) return [];
      if (!consistent(item, target)) conflicts.add(key(item.infoHash, item.fileIdx));
      const { filename, videoSize } = item.behaviorHints;
      const count = reportedSeeders(item);
      const candidate: VideoCandidate = {
        hash: item.infoHash,
        fileIndex: item.fileIdx,
        filename,
        bytes: videoSize ?? null,
        seeders: null,
        observedAt: null,
        ...(count === undefined ? {} : { reportedSeeders: count }),
      };
      return [{ candidate, ready: false }];
    }),
  );
  return choices.filter(
    ({ candidate }) => !conflicts.has(key(candidate.hash, candidate.fileIndex)),
  );
}

// Decide on the full response first. A later contradictory row can invalidate
// even the first candidate. Never publish identifiers or provider text.
function summarize(
  items: z.infer<typeof responseSchema>["streams"],
  decisions: Map<string, SearchReason>,
  accepted: number,
): SearchDiagnostics {
  const seen = new Set<string>();
  const candidates = items.slice(0, 5).map((item, index) => {
    if (!item) return describeCandidate(index + 1, "invalid");
    const id = key(item.infoHash, item.fileIdx);
    const decision = decisions.get(id) ?? "conflict";
    const reason = decision !== "conflict" && seen.has(id) ? "duplicate" : decision;
    seen.add(id);
    return describeCandidate(index + 1, reason, item.behaviorHints.filename);
  });
  return { total: items.length, accepted, candidates };
}

// Server-only lookup after a deliberate request. These are index hints, never
// proof of rights, readiness, or instructions to fetch a supplied URL.
export async function discoverEpisode(
  target: PlaybackTarget,
  signal?: AbortSignal,
  observe?: (diagnostics: SearchDiagnostics) => void,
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
    const decisions = observe ? new Map<string, SearchReason>() : null;
    const candidates: VideoCandidate[] = [];
    for (const { candidate } of files(streams, target)) {
      const decision = episodeDecision(candidate.filename, series, target);
      decisions?.set(key(candidate.hash, candidate.fileIndex), decision);
      if (decision === "accepted") candidates.push(candidate);
    }
    if (decisions) observe?.(summarize(streams, decisions, candidates.length));
    return candidates.length ? { status: "matches", candidates } : { status: "empty" };
  } catch {
    // Provider exceptions can contain arbitrary response bodies and headers.
    return { status: signal?.aborted ? "cancelled" : "unavailable" };
  }
}
