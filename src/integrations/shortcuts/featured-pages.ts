import { parse, type DefaultTreeAdapterTypes as Tree } from "parse5";
import type { ShortcutTarget } from "../../lib/shortcut";
import { attr, elements, text, visible } from "./html";
import { normalized, trustedTitles } from "./episode-evidence";
import { episodeSelector, safeLink } from "./episode-url";

export function readFeaturedPage(bytes: Uint8Array) {
  return [...elements(parse(new TextDecoder().decode(bytes)))];
}

function hasTitle(node: Tree.Element, target: ShortcutTarget) {
  const image = [...elements(node)].find((el) => el.tagName === "img" && visible(el));
  const name = text(node) || (image && attr(image, "alt"));
  return name && trustedTitles(target).some((title) => normalized(name) === normalized(title));
}

// Keep heading evidence local to the same small card or title block. Never
// pair it with the first matching episode in a page-wide list.
function* nearby(heading: Tree.Element) {
  let parent = heading.parentNode;
  for (let depth = 0; depth < 3 && parent && "tagName" in parent; depth++) {
    if (parent.tagName === "body") return;
    const nodes: Tree.Element[] = [];
    for (const el of elements(parent)) {
      if (nodes.length >= 64 || (el !== heading && /^h[1-6]$/.test(el.tagName))) return;
      nodes.push(el);
    }
    const shown = nodes.filter((el) => visible(el));
    if (shown.some((el) => /^season\s+\d+$/i.test(text(el)) && !/^season\s+0?1$/i.test(text(el))))
      return;
    yield shown;
    if (["article", "section", "header", "li"].includes(parent.tagName)) return;
    parent = parent.parentNode;
  }
}

function playLink(heading: Tree.Element, base: string) {
  for (const nodes of nearby(heading)) {
    const links = nodes.filter((el) => el.tagName === "a");
    if (!links.length) continue;
    const link = links[0];
    if (!link || links.length !== 1) return;
    const href = safeLink(attr(link, "href"), base);
    if (!href) return;
    const url = new URL(href);
    if ([...url.searchParams.keys()].some((key) => !/^(?:episode|ep|e|audio|lang)$/i.test(key)))
      return;
    const number = episodeSelector(href);
    const label = /^(?:play|watch) episode (\d+)$/i.exec(text(link));
    if (number && Number(label?.[1]) === number) return { href, number };
    return;
  }
}

export function featuredLink(nodes: Tree.Element[], target: ShortcutTarget, base: string) {
  const headings = nodes.filter(
    (el) => /^h[1-3]$/.test(el.tagName) && visible(el) && hasTitle(el, target),
  );
  return headings.length === 1 && headings[0] ? playLink(headings[0], base) : undefined;
}

function seriesHeading(nodes: Tree.Element[], target: ShortcutTarget) {
  const headings = nodes.filter((el) => el.tagName === "h1" && visible(el));
  const h = headings[0];
  return h && headings.length === 1 && hasTitle(h, target) ? h : null;
}

export function selectedRelease(nodes: Tree.Element[], target: ShortcutTarget, href: string) {
  const h = seriesHeading(nodes, target);
  if (!h) return null;
  const links = [...elements(h)].filter((el) => el.tagName === "a" && visible(el));
  const link = links[0];
  if (!link || links.length !== 1) return null;
  for (const block of nearby(h)) {
    const selected = block.filter(
      (el) => el.tagName === "span" && visible(el, true) && /^episode\s+\d/i.test(text(el)),
    );
    const first = selected[0];
    if (!first) continue;
    const number = Number(/^episode\s+(\d+)$/i.exec(text(first))?.[1]);
    if (selected.length !== 1 || number !== episodeSelector(href)) return null;
    const detail = safeLink(attr(link, "href"), href);
    return detail && !episodeSelector(detail) ? detail : null;
  }
  return null;
}

export function confirmsRelease(
  nodes: Tree.Element[],
  target: ShortcutTarget,
  detail: string,
  watch: string,
) {
  const h = seriesHeading(nodes, target);
  if (!h) return false;
  const ids = new Set<number>();
  for (const el of nodes) {
    if (el.tagName !== "a" || !visible(el)) continue;
    const id = /^https:\/\/(?:www\.)?themoviedb\.org\/tv\/(\d+)\/?$/i.exec(attr(el, "href"));
    if (id) ids.add(Number(id[1]));
  }
  if (!target.showId || ids.size !== 1 || !ids.has(target.showId)) return false;
  const player = new URL(watch);
  player.search = "";
  for (const block of nearby(h)) {
    if (
      block.some(
        (el) =>
          el.tagName === "a" &&
          /^(play|watch)( now)?$/i.test(text(el)) &&
          safeLink(attr(el, "href"), detail) === player.href,
      )
    )
      return true;
  }
  return false;
}
