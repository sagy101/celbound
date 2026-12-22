import type { Shortcut, ShortcutTarget } from "../../lib/shortcut";
import type { ShortcutObservation } from "../../lib/shortcut-observation";
import { readPublic } from "./http";

export function startObservation(service: Shortcut, target: ShortcutTarget): ShortcutObservation {
  const mode = target.episode && target.season ? service.mode : "title";
  return {
    method: service.search ? mode : "featured",
    reads: 0,
    aliasTried: false,
    episodeLink: false,
    selectorTried: false,
    seriesConfirmed: false,
    episodeConfirmed: false,
    reason: "unverified-series",
  };
}

// Count logical reads, never individual redirects or the addresses involved.
export async function readMatchPage(
  url: string,
  signal: AbortSignal,
  evidence: ShortcutObservation,
) {
  if (signal.aborted) return null;
  evidence.reads++;
  const page = await readPublic(url, signal, "html");
  if (!page) evidence.reason = "no-response";
  return page;
}
