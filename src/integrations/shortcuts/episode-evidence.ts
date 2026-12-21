import { episodeCode } from "../../lib/episode-code";
import type { ShortcutTarget } from "../../lib/shortcut";
import { normalizeEpisodeName, plainEpisodeName } from "./episode-name";

export type ListingKind = "series" | "season" | "episode" | "index" | "choice";
export interface Listing {
  kind: ListingKind;
  label: string;
  code?: string;
  name?: string | undefined;
  url?: string | undefined;
}

export function normalized(title: string) {
  return title.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
}

export function trustedTitles(target: ShortcutTarget) {
  return Array.from(new Set([target.title, ...(target.aliases ?? []).slice(0, 3)]));
}

export function strongName(name: string, target: ShortcutTarget) {
  if (target.repeatedName || !target.name || !target.season || !target.episode) return false;
  const key = normalizeEpisodeName(target.name);
  return !!key && key === normalizeEpisodeName(name);
}

// A title can suggest an alternate numbering for the user to review.
// It never overrides a missing series identity or certifies a different number.
export function identifyEpisode(
  target: ShortcutTarget,
  season: number,
  episode: number,
  name?: string,
): Listing | null {
  if (!target.season || !target.episode || !episode || !season) return null;
  const exact = target.season === season && target.episode === episode;
  if (!exact && !strongName(name ?? "", target)) return null;
  if (exact && name && target.name && plainEpisodeName(target.name) !== plainEpisodeName(name))
    return null;
  const code = episodeCode(season, episode);
  return {
    kind: exact ? "episode" : "choice",
    code,
    name,
    label: name ? code + " · " + name : code,
  };
}
