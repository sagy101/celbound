import type { Shortcut, ShortcutTarget, Resolution } from "../../lib/shortcut";
import { episodeCode } from "../../lib/episode-code";
import { observedEpisode } from "./release-page";
import { readPublic } from "./http";
import { confirmsRelease, featuredLink, readFeaturedPage, selectedRelease } from "./featured-pages";

function wasCancelled(signal: AbortSignal) {
  return signal.aborted;
}

async function read(href: string, signal: AbortSignal) {
  if (wasCancelled(signal)) return null;
  const page = await readPublic(href, signal, "html");
  return page?.url === href && !wasCancelled(signal) ? readFeaturedPage(page.bytes) : null;
}

// Without a native search we can only resolve a public feature. Require a
// known single-season show, a matching catalogue ID and reciprocal links.
export async function featuredEpisode(
  service: Shortcut,
  target: ShortcutTarget,
  signal: AbortSignal,
): Promise<Resolution | null> {
  const { season, episode, showId } = target;
  if (!target.singleSeason || !showId || showId < 1 || season !== 1 || !episode || episode < 1)
    return null;
  const root = service.origin + "/";
  const home = await read(root, signal);
  const feature = home && featuredLink(home, target, root);
  if (!feature) return null;
  const selected = await read(feature.href, signal);
  const detail = selected && selectedRelease(selected, target, feature.href);
  if (!detail) return null;
  const release = await read(detail, signal);
  if (!release || !confirmsRelease(release, target, detail, feature.href)) return null;

  let href = feature.href;
  if (episode !== feature.number) {
    const player = new URL(feature.href);
    player.search = "";
    const candidate = observedEpisode(player.href, [feature.href], target);
    if (!candidate) return null;
    href = candidate;
    const next = await read(href, signal);
    if (!next || selectedRelease(next, target, href) !== detail) return null;
  }
  return { kind: "episode", links: [{ href, label: episodeCode(season, episode) }] };
}
