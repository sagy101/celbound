import type { Destination, Resolution, Shortcut, ShortcutTarget } from "../../lib/shortcut";
import type { ShortcutObservation } from "../../lib/shortcut-observation";
import { queryURL, searchLink } from "../../lib/shortcut-url";
import { readMatchPage, startObservation } from "./match-observation";
import { episodePage } from "./episode-page";
import { trustedTitles, type ListingKind } from "./episode-evidence";

import { addMatch, resolve, type Matches } from "./match-result";
import { safeLink, episodeSelector } from "./episode-url";
import { observedEpisode, type Release } from "./release-page";
import { featuredEpisode } from "./featured";
interface Step {
  alias?: boolean;
  selector?: boolean;
  release?: Release | undefined;
  examples?: string[] | undefined;
  href: string;
  kind: ListingKind | "search";
}
const priority = { episode: 0, choice: 1, season: 2, index: 3, series: 4, search: 5 };
const maxRequests = 6;

function entries(
  base: string,
  links: ReturnType<typeof episodePage>["links"],
  step: Step,
  seen: Set<string>,
  release: Release | undefined,
  examples: string[],
  target: ShortcutTarget,
) {
  const list: Step[] = [];
  for (const link of links) {
    if (!link.url || (step.kind !== "search" && link.kind === "series")) continue;
    const raw = safeLink(link.url, base);
    const observed =
      raw && release && !release.original && link.kind === "index"
        ? observedEpisode(raw, examples, target)
        : undefined;
    const href = observed ?? raw;
    if (href && !seen.has(href) && !list.some((row) => row.href === href))
      list.push({
        kind: observed ? "episode" : link.kind,
        selector: !!observed,
        href,
        release: link.kind === "series" ? undefined : release,
        examples,
      });
    if (list.length === 24) break;
  }
  return list;
}

function searches(service: Shortcut, target: ShortcutTarget) {
  const pending: Step[] = [];
  if (!service.search) return pending;
  for (const title of trustedTitles(target)) {
    for (const href of new Set([
      searchLink(service, { ...target, title }),
      queryURL(service.search, title),
    ]))
      pending.push({ href, kind: "search", alias: title !== target.title });
  }
  return pending;
}

// An alias may surface an explicit episode after a series-only search.
// Require the original release and reject a competing edition before following it.
function sameRelease(
  links: ReturnType<typeof episodePage>["links"],
  page: string,
  shows: Map<string, Destination>,
) {
  const parents = links.filter((link) => link.kind === "series" || link.kind === "season");
  return (
    parents.length > 0 &&
    parents.every((link) => {
      const href = link.url && safeLink(link.url, page);
      return href && shows.has(href);
    })
  );
}

export async function matchEpisode(
  service: Shortcut,
  target: ShortcutTarget,
  signal: AbortSignal,
  observe?: (summary: ShortcutObservation) => void,
): Promise<Resolution | null> {
  const evidence = startObservation(service, target);
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(14000)]);
  const result = service.search
    ? await matchSearch(service, target, timeout, evidence)
    : await featuredEpisode(service, target, timeout, evidence);
  if (signal.aborted) return null;
  if (result?.kind === "episode") {
    evidence.episodeConfirmed = true;
    evidence.reason = "episode";
  } else if (timeout.aborted) evidence.reason = "timeout";
  observe?.(evidence);
  return result;
}

async function matchSearch(
  service: Shortcut,
  target: ShortcutTarget,
  timeout: AbortSignal,
  evidence: ShortcutObservation,
): Promise<Resolution | null> {
  const pending = searches(service, target);
  const seen = new Set<string>();
  const matches: Matches = { shows: new Map(), episodes: new Map(), alternatives: new Map() };
  const { shows, episodes, alternatives } = matches;
  let competingEpisodes = false;
  let editions = false;
  while (evidence.reads < maxRequests && pending.length) {
    if (timeout.aborted) break;
    const step = pending.sort((a, b) => priority[a.kind] - priority[b.kind]).shift();
    if (!step) break;
    if (step.kind === "search" && (alternatives.size || competingEpisodes)) break;
    const supplement = step.kind === "search" && shows.size > 0;
    if (
      supplement &&
      (!target.episode || shows.size > 1 || evidence.episodeLink || evidence.selectorTried)
    )
      break;
    if (episodes.size && step.kind !== "episode") break;
    if (step.alias) evidence.aliasTried = true;
    if (step.selector) evidence.selectorTried = true;
    else if (step.kind === "episode") evidence.episodeLink = true;
    seen.add(step.href);
    const page = await readMatchPage(step.href, timeout, evidence);
    if (!page) continue;
    if (evidence.reason === "no-response")
      evidence.reason = supplement ? "missing-episode" : "unverified-series";
    if (new URL(page.url).origin !== service.origin) continue;
    seen.add(page.url);
    const { primary, links, release, examples } = episodePage(
      page.bytes,
      target,
      page.url,
      step.release,
      step.kind === "search",
    );
    if (supplement && !sameRelease(links, page.url, shows)) continue;
    const hints =
      step.examples ??
      examples
        .map((link) => safeLink(link, page.url))
        .filter((url): url is string => !!url && !!episodeSelector(url));
    if (step.kind === "episode") evidence.reason = "unverified-episode";
    if (!supplement && (step.kind !== "search" || page.url !== step.href) && primary) {
      const href = safeLink(page.url, service.origin);
      if (href && addMatch(matches, href, primary, step.kind, release, target, evidence)) continue;
    }
    if (editions || step.kind === "episode" || step.kind === "choice") continue;
    const next = entries(page.url, links, step, seen, release, hints, target);
    const seasons = next.filter((row) => row.kind === "season");
    const versions = seasons.length > 1 ? seasons : next.filter((row) => row.kind === "series");
    if (step.kind === "search" && versions.length > 1) {
      // Resolving the first edition all the way down can exhaust the budget
      // before a same-name remake is even inspected.
      editions = true;
      pending.length = 0;
      pending.push(...versions.slice(0, 3));
    } else {
      for (const row of next)
        if (
          (!supplement || row.kind === "episode") &&
          !pending.some((item) => item.href === row.href)
        )
          pending.push(row);
      if (pending.filter((item) => item.kind === "episode").length > 1) competingEpisodes = true;
    }
  }
  if (evidence.reads === maxRequests && pending.length && !episodes.size)
    evidence.reason = "request-limit";
  return resolve(matches, editions, competingEpisodes, evidence);
}
