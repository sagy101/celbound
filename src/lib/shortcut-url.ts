import { episodeCode } from "./episode-code";
import type { Shortcut, ShortcutTarget } from "./shortcut";
import { siteSearch } from "./site-search";

export function queryURL(template: string, query: string) {
  return template.replace("{query}", () => encodeURIComponent(query));
}

export function searchLink(service: Shortcut, target: ShortcutTarget) {
  const { season, episode, title } = target;
  if (!service.search) return siteSearch(new URL(service.origin).hostname, target);
  const suffix =
    service.mode === "episode" && season && episode ? " " + episodeCode(season, episode) : "";
  return queryURL(service.search, title.trim() + suffix);
}
