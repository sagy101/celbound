import { hasEpisodePrefix, plainEpisodeName } from "./episode-name";
import {
  cardHeading,
  selectionConflict,
  recordSelection,
  releaseIdentity,
  edition,
  releaseLink,
  selectedEpisode,
  type Evidence,
  type Release,
} from "./release-page";
import { conflictingSelector } from "./episode-url";
import { originalPair, originalWatch } from "./original-season";
import { parse } from "parse5";
import type { ShortcutTarget } from "../../lib/shortcut";
import { attr, elements, text, visible } from "./html";
import { jsonLd } from "./json-ld";
import { structuredListings } from "./structured-listings";
import {
  trustedTitles,
  normalized,
  strongName,
  identifyEpisode,
  type Listing,
  type ListingKind,
} from "./episode-evidence";

const pair =
  /^(?:s(?:eason)?\s*(\d{1,4})[\s,.:·–—-]*e(?:p(?:isode)?)?\.?\s*(\d{1,5})|(\d{1,4})\s*[x×]\s*(\d{1,5}))(?:\s*[:·–—-]\s*(.+))?$/u;
const season = /^(?:s|season)\s*(\d{1,4})$/;
const number = /^(?:e|ep\.?|episode)\s*(\d{1,5})(?:\s*[:·–—-]\s*(.+))?$/u;
const indexes = /^(?:(?:view|see|all|full) )*(?:episodes|episode (?:list|guide)|seasons)$/;
const separator = /^[\s.:·–—-]+/u;

function classify(
  value: string,
  target: ShortcutTarget,
  context?: ListingKind,
  prefix?: string,
): Listing | null {
  for (const title of trustedTitles(target)) {
    const found = classifyLabel(value, { ...target, title }, context, prefix);
    if (found) return found;
  }
  return null;
}

function classifyLabel(
  value: string,
  target: ShortcutTarget,
  context?: ListingKind,
  prefix?: string,
): Listing | null {
  const title = normalized(target.title);
  const name = normalized(value);
  if (!title || !name || name.length > 500) return null;
  if (name === title && !prefix) return { kind: "series", label: value };
  const after = name.slice(title.length);
  const hasTitle = name.startsWith(title) && separator.test(after);
  if (!hasTitle && !context) return null;
  const suffix = hasTitle ? after.replace(separator, "") : name;
  if (!prefix && indexes.test(suffix)) return { kind: "index", label: value };
  if (!target.season || !target.episode) return null;
  if (!prefix && Number(season.exec(suffix)?.[1]) === target.season)
    return { kind: "season", label: value };
  const coordinates = pair.exec(suffix);
  const single = context === "season" ? number.exec(suffix) : null;
  if (!coordinates && !single) return null;
  const subtitle = coordinates?.[5] ?? single?.[2];
  if ((prefix && subtitle) || (subtitle && /^\d/.test(subtitle))) return null;
  const seasonId = coordinates ? Number(coordinates[1] ?? coordinates[3]) : target.season;
  const episodeId = Number(coordinates?.[2] ?? coordinates?.[4] ?? single?.[1]);
  const displayed = subtitle ? value.trim().slice(-subtitle.length) : prefix;
  return identifyEpisode(target, seasonId, episodeId, displayed);
}

function heading(value: string, target: ShortcutTarget) {
  // Some catalogues put the episode title before the series and coordinates.
  const label = (value.split(/\s+[|｜](?:\s|$)/u)[0] ?? "").trim();
  const direct = classify(label, target);
  if (direct) return direct;
  const [part, ...rest] = label.split(/ [–—-] /u);
  if (part && rest.length) return classify(rest.join(" - "), target, undefined, part);
  return null;
}

// Slugs are hints to check a detail page, never sufficient for a match.
function episodePath(path: string, target: ShortcutTarget) {
  const code = /(?:^|[-/])(?:s(\d+)e(\d+)|(\d+)x(\d+))(?=[-/]|$)/i.exec(path);
  return (
    code &&
    Number(code[1] ?? code[3]) === target.season &&
    Number(code[2] ?? code[4]) === target.episode
  );
}

function readDocument(bytes: Uint8Array, target: ShortcutTarget, page: string) {
  let paired = false;
  const document = parse(new TextDecoder().decode(bytes));
  const evidence: Evidence = { anchors: [], seasons: new Set(), selected: [], markers: [] };
  const records: ReturnType<typeof jsonLd> = [];
  const titles: string[] = [];
  const headings: string[] = [];
  for (const el of elements(document)) {
    if (el.tagName === "script") for (const row of jsonLd(el)) records.push(row);
    if (el.tagName === "title") titles.push(text(el));
    if (el.tagName === "h1" && visible(el)) headings.push(text(el));
    recordSelection(el, evidence);
    if (el.tagName !== "a") continue;
    const url = attr(el, "href");
    const label = text(el) || attr(el, "aria-label") || attr(el, "title");
    if (!url || url.length > 1024) continue;
    if (!paired && originalPair(el, page, target)) paired = true;
    const heading = cardHeading(el);
    const card = el.parentNode;
    const example =
      /^play episode \d+$/i.test(label) &&
      card &&
      "tagName" in card &&
      card.tagName === "article" &&
      [...elements(card)].some(
        (child) =>
          child.tagName === "img" &&
          trustedTitles(target).some((t) => normalized(t) === normalized(attr(child, "alt"))),
      );
    if (label || heading)
      evidence.anchors.push({
        label: label.length <= 500 ? label : "",
        url,
        ...(!visible(el) && { hidden: true }),
        ...(attr(el, "aria-current") === "page" && { active: true }),
        ...(example && { example: true }),
        ...(heading && heading.length <= 500 && { heading }),
      });
  }
  return { ...evidence, records, titles, headings, paired };
}

function supportsEpisode(label: string, target: ShortcutTarget, primary: Listing) {
  const visible = heading(label, target) ?? classify(label, target, "season");
  if (visible?.kind === "series") return true;
  if (visible) return visible.kind === primary.kind && visible.code === primary.code;

  // A prefix is itself numbering evidence. Check it before comparing names.
  const name = primary.name ?? target.name;
  if (!name || plainEpisodeName(label) !== plainEpisodeName(name)) return false;
  if (!hasEpisodePrefix(label)) return true;
  const prefix = /^(?:第(\d+)[話话回]|#?(\d+)\s*[-.:])/u.exec(normalized(label));
  return primary.kind === "episode" && Number(prefix?.[1] ?? prefix?.[2]) === target.episode;
}

function identity(doc: ReturnType<typeof readDocument>, self: Listing[], target: ShortcutTarget) {
  for (const label of [...doc.titles, ...doc.headings]) {
    const listing = heading(label, target);
    if (listing) self.push(listing);
    else if (
      !pair.test(normalized(label)) &&
      /(?:^|\s)(?:s(?:eason)?\s*\d+[\s,.:·–—-]*e(?:p(?:isode)?)?\.?\s*\d+|\d+\s*[x×]\s*\d+)/iu.test(
        label,
      )
    )
      return;
  }
  const primary = ["choice", "episode", "season", "index", "series"]
    .map((kind) => self.find((row) => row.kind === kind))
    .find((row) => row !== undefined);
  if (primary?.kind === "episode" || primary?.kind === "choice") {
    if (doc.headings.some((label) => !supportsEpisode(label, target, primary))) return;
    if (doc.titles.some((label) => /[|｜]\s*(?:episode|ep|season)\s*\d+/iu.test(label))) return;
  }
  return primary;
}

export function episodePage(
  bytes: Uint8Array,
  target: ShortcutTarget,
  page: string,
  parent?: Release,
  search = false,
) {
  const doc = readDocument(bytes, target, page);
  const release = releaseIdentity(doc, target, page);
  const verified = parent ?? release;
  const context = verified ? { ...target, title: verified.title } : target;
  const { self, children, conflict } = structuredListings(doc.records, context, page);
  const rejected = conflict || release === null;
  if (parent?.original) {
    const match = rejected ? undefined : originalWatch(doc, page, target, parent);
    return match ?? { primary: undefined, release: undefined, links: [], examples: [] };
  }
  const landing = parent && !rejected ? selectedEpisode(doc, target, page, parent) : null;
  const direct = identity(doc, self, context);
  const explicit = direct?.kind === "episode" || direct?.kind === "choice";
  const primary: Listing | undefined =
    rejected || ((parent || direct?.kind === "episode") && selectionConflict(doc, target))
      ? undefined
      : explicit
        ? direct
        : parent
          ? (landing ?? undefined)
          : release
            ? { kind: "series", label: release.title }
            : direct;
  if (
    primary?.kind === "series" &&
    target.season &&
    (conflictingSelector(page, target) ||
      doc.titles.some((title) =>
        Array.from(title.matchAll(/\bs(?:eason)?\s*(\d+)\b/gi)).some(
          (match) => Number(match[1]) !== target.season,
        ),
      ))
  ) {
    return { primary: undefined, release: undefined, links: [], examples: [] };
  }
  const index = release ?? parent;
  if (
    !search &&
    !parent &&
    !release &&
    !rejected &&
    primary?.kind === "series" &&
    doc.paired &&
    !doc.titles.some((t) => /\bs(?:eason)?\s*\d+/i.test(t)) &&
    !doc.seasons.size &&
    doc.headings.length === 1 &&
    trustedTitles(target).some((t) => normalized(t) === normalized(doc.headings[0] ?? ""))
  ) {
    const plays = doc.anchors.flatMap((a) => {
      if (a.hidden) return [];
      const play = releaseLink(a, target, page);
      return play?.kind === "index" ? [play] : [];
    });
    if (plays.length === 1)
      return {
        primary,
        release: { href: page, title: doc.headings[0] ?? target.title, original: true as const },
        examples: [],
        links: plays,
      };
  }
  const examples: string[] = [];
  const links: Listing[] = [...children];
  for (const link of doc.anchors) {
    if (search && link.example) examples.push(link.url);
    const card = link.heading ?? link.label;
    if (search && (link.heading || / 0\d+$/.test(card)) && edition(card, target)) {
      links.push({ kind: "season", label: card, url: link.url });
      continue;
    }
    const listing =
      classify(link.label, target, primary?.kind) ??
      (search && link.heading ? classify(link.heading, target) : null) ??
      (index && !rejected ? releaseLink(link, target, page) : null);
    if (listing) links.push({ ...listing, url: link.url });
    else if (primary && episodePath(link.url.split(/[?#]/)[0] ?? "", target))
      links.push({ ...link, kind: "episode" });
    else if (primary && strongName(link.label, target)) links.push({ ...link, kind: "choice" });
  }
  const alternatives = new Set(links.filter((row) => row.kind === "choice").map((row) => row.url));
  return {
    primary,
    release: rejected ? undefined : index,
    examples,
    links: alternatives.size > 1 ? links.filter((row) => row.kind !== "choice") : links,
  };
}
