import type { Destination, Resolution, Shortcut, ShortcutTarget } from "../../lib/shortcut";
import { queryURL, searchLink } from "../../lib/shortcut-url";
import { readPublic } from "./http";
import { episodePage } from "./episode-page";
import { trustedTitles, type ListingKind } from "./episode-evidence";

import { conflictingSelector, safeLink, episodeSelector } from "./episode-url";
import { observedEpisode, type Release } from "./release-page";
import { featuredEpisode } from "./featured";
interface Step {
  release?: Release | undefined;
  examples?: string[] | undefined;
  href: string;
  kind: ListingKind | "search";
}
const priority = { episode: 0, choice: 1, season: 2, index: 3, series: 4, search: 5 };
const maxRequests = 6;

function destinations(rows: Map<string, Destination>) {
  const options = Array.from(rows.values()).slice(0, 3);
  const hints = options.map((row) =>
    new URL(row.href).pathname.split("/").find((part) => /^\d{1,8}$/.test(part)),
  );
  const distinct =
    hints.every((hint) => hint !== undefined) && new Set(hints).size === options.length;
  return options.map((row, index) => {
    if (!options.some((other) => other !== row && other.label === row.label)) return row;
    const id = distinct ? hints[index] : undefined;
    return { ...row, label: row.label + " · #" + (id ?? String(index + 1)) };
  });
}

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
      raw && release && link.kind === "index" ? observedEpisode(raw, examples, target) : undefined;
    const href = observed ?? raw;
    if (href && !seen.has(href) && !list.some((row) => row.href === href))
      list.push({
        kind: observed ? "episode" : link.kind,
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
      pending.push({ href, kind: "search" });
  }
  return pending;
}

interface Matches {
  shows: Map<string, Destination>;
  episodes: Map<string, Destination>;
  alternatives: Map<string, Destination>;
}

function resolve(
  { shows, episodes, alternatives }: Matches,
  editions: boolean,
  competingEpisodes: boolean,
): Resolution | null {
  if (competingEpisodes && episodes.size < 2)
    return shows.size ? { kind: "series", links: destinations(shows) } : null;
  if (editions) return shows.size > 1 ? { kind: "choices", links: destinations(shows) } : null;
  if (alternatives.size === 1 && !episodes.size)
    return { kind: "choices", links: destinations(alternatives) };
  const options = episodes.size ? episodes : shows;
  if (!options.size) return null;
  const links = destinations(options);
  if (links.length > 1) return { kind: "choices", links };
  return { kind: episodes.size ? "episode" : "series", links };
}

export async function matchEpisode(
  service: Shortcut,
  target: ShortcutTarget,
  signal: AbortSignal,
): Promise<Resolution | null> {
  const pending = searches(service, target);
  const seen = new Set<string>();
  const matches: Matches = { shows: new Map(), episodes: new Map(), alternatives: new Map() };
  const { shows, episodes, alternatives } = matches;
  let competingEpisodes = false;
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(14000)]);
  if (!service.search) return featuredEpisode(service, target, timeout);
  let editions = false;
  for (let requests = 0; requests < maxRequests && pending.length; requests++) {
    if (timeout.aborted) break;
    const step = pending.sort((a, b) => priority[a.kind] - priority[b.kind]).shift();
    if (!step || (step.kind === "search" && (shows.size || episodes.size || alternatives.size)))
      break;
    if (episodes.size && step.kind !== "episode") break;
    seen.add(step.href);
    const page = await readPublic(step.href, timeout, "html");
    if (!page || signal.aborted) continue;
    if (new URL(page.url).origin !== service.origin) continue;
    seen.add(page.url);
    const { primary, links, release, examples } = episodePage(
      page.bytes,
      target,
      page.url,
      step.release,
      step.kind === "search",
    );
    const hints =
      step.examples ??
      examples
        .map((link) => safeLink(link, page.url))
        .filter((url): url is string => !!url && !!episodeSelector(url));
    const href = safeLink(page.url, service.origin);
    const resolved = step.kind !== "search" || page.url !== step.href;
    if (resolved && primary && href) {
      if (primary.kind === "episode" && conflictingSelector(href, target)) continue;
      const label = primary.label
        .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
        .trim()
        .slice(0, 160);
      if (primary.kind === "episode" || primary.kind === "choice") {
        const group = primary.kind === "episode" ? episodes : alternatives;
        group.set(href, { href, label });
        continue;
      }
      if (
        primary.kind === "series" &&
        (step.kind === "series" || step.kind === "search" || (step.kind === "season" && release))
      )
        shows.set(href, { href, label });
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
        if (!pending.some((item) => item.href === row.href)) pending.push(row);
      if (pending.filter((item) => item.kind === "episode").length > 1) competingEpisodes = true;
    }
  }
  return signal.aborted ? null : resolve(matches, editions, competingEpisodes);
}
