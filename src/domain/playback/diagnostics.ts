// Keep provider data out of research. These labels are the entire vocabulary
// shared by discovery, the research event validator and the offline export.
export const searchReasons = [
  "accepted",
  "invalid",
  "conflict",
  "duplicate",
  "unsupported",
  "unsafe",
  "series",
  "coordinates",
  "title",
  "metadata",
  "ambiguous",
] as const;
export const searchContainers = ["mp4", "webm", "mkv", "other"] as const;
export const searchResolutions = ["480p", "720p", "1080p", "2160p", "other"] as const;
export type SearchReason = (typeof searchReasons)[number];
export interface SearchCandidate {
  rank: number;
  reason: SearchReason;
  container: (typeof searchContainers)[number];
  resolution: (typeof searchResolutions)[number];
}
export interface SearchDiagnostics {
  total: number;
  accepted: number;
  candidates: SearchCandidate[];
}

export function describeCandidate(
  rank: number,
  reason: SearchReason,
  filename = "",
): SearchCandidate {
  const lower = filename.toLowerCase();
  const tags = lower.split(/[^a-z0-9]+/u);
  return {
    rank,
    reason,
    container: searchContainers.find((value) => lower.endsWith("." + value)) ?? "other",
    resolution: searchResolutions.find((value) => tags.includes(value)) ?? "other",
  };
}
