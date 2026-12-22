import type { Shortcut, ShortcutTarget, Resolution } from "../../lib/shortcut";
import type { ShortcutObservation } from "../../lib/shortcut-observation";
import { episodeCode } from "../../lib/episode-code";
import { observedEpisode } from "./release-page";
import { confirmsRelease, featuredLink, readFeaturedPage, selectedRelease } from "./featured-pages";
import { readMatchPage, startObservation } from "./match-observation";

// Without a native search we can only resolve a public feature. Require a
// known single-season show, a matching catalogue ID and reciprocal links.
export async function featuredEpisode(
  service: Shortcut,
  target: ShortcutTarget,
  signal: AbortSignal,
  evidence: ShortcutObservation = startObservation(service, target),
): Promise<Resolution | null> {
  async function read(href: string) {
    const page = await readMatchPage(href, signal, evidence);
    return page?.url === href && !signal.aborted ? readFeaturedPage(page.bytes) : null;
  }
  const { season, episode, showId } = target;
  evidence.reason = "ineligible-feature";
  if (!target.singleSeason || !showId || showId < 1 || season !== 1 || !episode || episode < 1)
    return null;
  const root = service.origin + "/";
  evidence.reason = "no-feature";
  const home = await read(root);
  const feature = home && featuredLink(home, target, root);
  if (!feature) return null;
  evidence.episodeLink = true;
  evidence.reason = "unverified-series";
  const selected = await read(feature.href);
  const detail = selected && selectedRelease(selected, target, feature.href);
  if (!detail) return null;
  const release = await read(detail);
  if (!release || !confirmsRelease(release, target, detail, feature.href)) return null;

  evidence.seriesConfirmed = true;
  let href = feature.href;
  if (episode !== feature.number) {
    const series: Resolution = { kind: "series", links: [{ href: detail, label: target.title }] };
    const player = new URL(feature.href);
    player.search = "";
    const candidate = observedEpisode(player.href, [feature.href], target);
    evidence.reason = "missing-episode";
    if (!candidate) return series;
    href = candidate;
    evidence.selectorTried = true;
    evidence.reason = "unverified-episode";
    const next = await read(href);
    // Keep the verified series on timeout. matchEpisode handles caller cancellation.
    if (!next || selectedRelease(next, target, href) !== detail) return series;
  }
  return { kind: "episode", links: [{ href, label: episodeCode(season, episode) }] };
}
