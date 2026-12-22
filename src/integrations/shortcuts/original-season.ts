import type { DefaultTreeAdapterTypes as Tree } from "parse5";
import type { ShortcutTarget } from "../../lib/shortcut";
import { normalized, strongName, trustedTitles, type Listing } from "./episode-evidence";
import { safeLink, episodeSelector, conflictingSelector } from "./episode-url";
import { attr, elements, text, visible } from "./html";
import { hasEpisodePrefix } from "./episode-name";
import {
  selectedEpisode,
  selectionConflict,
  type Anchor,
  type Release,
  type Evidence,
} from "./release-page";

// A self-linked original paired with its explicitly numbered sequel is a lead,
// never enough on its own to certify an episode.
export function originalPair(link: Tree.Element, page: string, target: ShortcutTarget) {
  if (
    target.season !== 1 ||
    safeLink(attr(link, "href"), page) !== page ||
    conflictingSelector(page, { season: 1 }) ||
    !strongName(target.name ?? "", target) ||
    !visible(link)
  )
    return false;
  const container = link.parentNode;
  if (!container || !("tagName" in container)) return false;
  const parent = container.parentNode;
  if (!parent || !("tagName" in parent)) return false;
  const cards = parent.childNodes.filter((n) => "tagName" in n);
  if (cards.length !== 2 || cards[0] !== container) return false;
  const pair = [...elements(parent)].filter((node) => node.tagName === "a" && visible(node));
  const sequel = pair[1];
  if (pair.length !== 2 || pair[0] !== link || !sequel) return false;
  const next = safeLink(attr(sequel, "href"), page);
  if (!next || next === page || conflictingSelector(next, { season: 2 })) return false;
  const labels = (node: Tree.Element) =>
    [...elements(node)]
      .filter((n) => /^(span|h[2-6])$/.test(n.tagName) && visible(n))
      .map((n) => normalized(text(n)));
  const first = labels(link);
  const second = labels(sequel);
  return (
    !first.some((s) => /^s(?:eason)?\s*\d/.test(s)) &&
    !second.some((s) => /^s(?:eason)?\s*\d/.test(s) && s !== "season 2") &&
    second.includes("season 2") &&
    trustedTitles(target).some(
      (name) => first.includes(normalized(name)) && second.includes(normalized(name) + " season 2"),
    )
  );
}

// Require the same numbered, named entry on the destination itself. Never
// infer a selector from a different episode of a provisionally matched season.
function namedEpisode(
  anchors: Anchor[],
  page: string,
  target: ShortcutTarget,
): Listing | undefined {
  const matches = new Map<string, Listing>();
  for (const anchor of anchors) {
    if (anchor.hidden) continue;
    const label = anchor.heading ?? anchor.label;
    const part = /^(\d{1,5})\.\s*(.+)$/u.exec(label);
    if (!part || Number(part[1]) !== target.episode) continue;
    const url = safeLink(anchor.url, page);
    if (
      !url ||
      episodeSelector(url) !== target.episode ||
      conflictingSelector(url, target) ||
      hasEpisodePrefix(part[2] ?? "") ||
      !strongName(part[2] ?? "", target)
    )
      return;
    matches.set(url, { kind: "episode", label, url });
  }
  if (matches.size === 1) return matches.values().next().value;
}

type Page = Evidence & { headings: string[]; titles: string[] };

// The watch index may open on a different episode. Check its own identity
// before using its links, then verify the requested episode independently.
export function originalWatch(doc: Page, page: string, target: ShortcutTarget, parent: Release) {
  const named = namedEpisode(doc.anchors, page, target);
  if (!named) return;
  const selected = named.url === page;
  const number = Number(/episode\s+(\d+)$/i.exec(doc.headings[0] ?? "")?.[1]);
  const current = selected ? target : { ...target, episode: number };
  if (!current.episode || selectionConflict(doc, current)) return;
  for (const anchor of doc.anchors) {
    if (!anchor.active || anchor.hidden) continue;
    const href = safeLink(anchor.url, page);
    const part = /^(\d+)\./.exec(anchor.heading ?? anchor.label);
    if (
      !href ||
      conflictingSelector(href, current) ||
      (part && Number(part[1]) !== current.episode)
    )
      return;
  }
  const landing = selectedEpisode(doc, current, page, parent);
  if (!landing) return;
  return { primary: selected ? landing : undefined, links: [named], examples: [], release: parent };
}
