import type { DefaultTreeAdapterTypes as Tree } from "parse5";
import type { ShortcutTarget } from "../../lib/shortcut";
import { attr, elements, text, visible } from "./html";
import { normalized, trustedTitles, identifyEpisode, type Listing } from "./episode-evidence";
import { conflictingSelector, safeLink, episodeSelector } from "./episode-url";

export interface Release {
  original?: true;
  href: string;
  title: string;
}
export interface Anchor {
  label: string;
  url: string;
  heading?: string;
  example?: boolean;
  hidden?: boolean;
  active?: boolean;
}
export interface Evidence {
  anchors: Anchor[];
  seasons: Set<number>;
  selected: string[];
  markers: string[];
}

export function cardHeading(el: Tree.Element) {
  for (const child of elements(el)) {
    if (/^h[1-6]$/.test(child.tagName)) return text(child);
  }
  const prefix = el.childNodes.filter((n) => "tagName" in n);
  if (
    prefix[0]?.tagName === "b" &&
    prefix[1]?.tagName === "span" &&
    /^\d+\.$/.test(text(prefix[0]))
  )
    return text(prefix[0]) + " " + text(prefix[1]);
  return undefined;
}

export function recordSelection(el: Tree.Element, evidence: Evidence) {
  const active = attr(el, "aria-current") === "page";
  if (!active && !/^(h[2-6]|strong|p|span|b|div)$/.test(el.tagName)) return;
  if (!active && (el.childNodes.length > 8 || el.childNodes.some((n) => "tagName" in n))) return;
  const label = text(el);
  if (label.length > 160) return;
  const season = /^season\s*(\d+)$/i.exec(label);
  const marker = /^(?:season\s*\d+\s*)?(?:episode|ep\.?|e)\s*\d+\b/i.test(label);
  if ((!season && !marker) || !visible(el, false, active)) return;
  if (!active) {
    for (let node: Tree.ParentNode | null = el; node && "tagName" in node; node = node.parentNode)
      if (["a", "button", "li"].includes(node.tagName)) return;
  }
  const parent = el.parentNode;
  if (season) evidence.seasons.add(Number(season[1]));
  else if (active || (parent && "tagName" in parent && parent.tagName === "main"))
    evidence.selected.push(label);
  else if (/^h[2-6]$/.test(el.tagName)) evidence.markers.push(label);
}

const coordinates =
  /^(?:s(?:eason)?\s*(\d+)\s*)?(?:episode|ep\.?|e)\s*(\d{1,5})(?:\s*[-:–—]\s*(.+))?$/i;
function agrees(value: string, target: ShortcutTarget) {
  const match = coordinates.exec(value);
  return !!(
    match &&
    target.season &&
    (!match[1] || Number(match[1]) === target.season) &&
    Number(match[2]) === target.episode &&
    identifyEpisode(target, target.season, target.episode, match[3])
  );
}

export function selectionConflict(doc: Evidence, target: ShortcutTarget) {
  return (
    (doc.seasons.size > 0 &&
      (doc.seasons.size !== 1 || !target.season || !doc.seasons.has(target.season))) ||
    [...doc.markers, ...doc.selected].some((label) => !agrees(label, target))
  );
}

// A numbered edition is only a lead. Verify it against this release's own season marker.
export function edition(label: string, target: ShortcutTarget) {
  const suffix = /\s+(\d{1,3})$/.exec(normalized(label));
  return (
    !!suffix &&
    Number(suffix[1]) === target.season &&
    trustedTitles(target).some(
      (title) => normalized(title) === normalized(label).slice(0, suffix.index),
    )
  );
}

export function releaseIdentity(
  doc: Evidence & { headings: string[] },
  target: ShortcutTarget,
  page: string,
) {
  if (!target.season || !target.episode || doc.headings.length !== 1) return;
  const title = doc.headings[0] ?? "";
  if (
    !edition(title, target) &&
    !trustedTitles(target).some((t) => normalized(t) === normalized(title))
  )
    return;
  const seasons = new Set(doc.seasons);
  for (const anchor of doc.anchors) {
    const marker = /^season\s*(\d{1,4})(?!\d)/i.exec(anchor.label);
    if (marker && safeLink(anchor.url, page) === page) seasons.add(Number(marker[1]));
  }
  if (!seasons.size || seasons.size > 1) return;
  return seasons.size === 1 && seasons.has(target.season) ? { href: page, title } : null;
}

const single = /^(?:episode|ep\.?|e)\s*(\d{1,5})(?:\s*[-:–—]\s*(.+))?$/i;

export function releaseLink(
  link: Anchor,
  target: ShortcutTarget,
  base: string,
): Listing | undefined {
  const label = link.heading ?? link.label;
  if (/^(?:watch(?: now)?|play)$/i.test(label)) return { kind: "index", label, url: link.url };
  const part = single.exec(label) ?? /^(\d{1,5})\.(?!\d)\s*(.*)$/.exec(label);
  const number = part?.[1];
  if (number && Number(number) === target.episode) {
    if (
      part[2] &&
      target.season &&
      !identifyEpisode(target, target.season, Number(number), part[2])
    )
      return;
    const url = safeLink(link.url, base);
    if (!url || conflictingSelector(url, target)) return;
    return { kind: "episode", label, url };
  }
}

// A published Play link and a numbered example must describe exactly the same watch path.
export function observedEpisode(base: string, examples: string[], target: ShortcutTarget) {
  const play = new URL(base);
  if (play.search || !target.episode) return;
  const urls = new Set<string>();
  for (const candidate of examples) {
    const url = new URL(candidate);
    if (url.origin !== play.origin || url.pathname !== play.pathname || !episodeSelector(candidate))
      continue;
    if ([...url.searchParams.keys()].some((key) => !/^(ep|e|episode|lang|audio)$/i.test(key)))
      continue;
    for (const key of url.searchParams.keys()) {
      if (/^(ep|e|episode)$/i.test(key)) url.searchParams.set(key, String(target.episode));
    }
    urls.add(url.href);
  }
  if (urls.size === 1) return [...urls][0];
}

export function selectedEpisode(
  doc: Evidence & { headings: string[]; titles: string[] },
  target: ShortcutTarget,
  page: string,
  release: Release,
) {
  if (!target.episode || !target.season || doc.headings.length !== 1) return;
  if (conflictingSelector(page, target)) return;
  if (
    [...new URL(page).searchParams.keys()].some((key) => /^(ep|episode|e)$/i.test(key)) &&
    !episodeSelector(page)
  )
    return;
  if (doc.seasons.size && (doc.seasons.size !== 1 || !doc.seasons.has(target.season))) return;
  const title = normalized(release.title);
  const label = normalized(doc.headings[0] ?? "").replace(/^watch /, "");
  const back = doc.anchors.filter((a) => normalized(a.label) === title);
  if (back.some((a) => safeLink(a.url, page) !== release.href)) return;
  const labels = [...doc.selected];
  if (label.startsWith(title + " ")) labels.push(label.slice(title.length + 1));
  else if (label !== title) {
    if (!back.length) return;
    labels.push(label);
  }
  if (!labels.length) return;
  for (const value of doc.titles) {
    const [head = "", ...rest] = normalized(value).split(/[|｜]/);
    if (rest.some((part) => /\b(?:s(?:eason)?\s*\d+|e(?:pisode)?\s*\d+)/i.test(part))) return;
    const name = head.trim().replace(/^watch /, "");
    if (name === title) continue;
    if (
      back.length &&
      head.startsWith("watch " + title + " - ") &&
      !/\d/.test(name.slice(title.length))
    )
      continue;
    if (name.startsWith(title + " ")) {
      labels.push(name.slice(title.length).replace(/^[\s:–—-]+/u, ""));
    } else {
      const heading = /^season (\d+) (.+)$/.exec(name);
      if (
        !back.length ||
        !heading ||
        Number(heading[1]) !== target.season ||
        !target.name ||
        normalized(target.name) !== heading[2]
      )
        return;
    }
  }
  if (!labels.every((value) => agrees(value, target))) return;
  return identifyEpisode(target, target.season, target.episode);
}
