import { parse } from "parse5";
import type { Inspection } from "../../lib/shortcut";
import { chooseForm } from "./choose-form";
import { favicon } from "./favicon";
import { attr, elements, text } from "./html";
import { readPublic } from "./http";
import { searchForms } from "./search-forms";

function displayName(raw: string) {
  const label = raw
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (!label || label.length > 48 || /^(?:home(?:page)?|welcome|thank you)[!.]*$/iu.test(label))
    return;
  return label;
}

async function identifySearch(
  options: [string, string][],
  assist: boolean,
  signal: AbortSignal,
): Promise<Pick<Inspection, "status" | "search" | "canAssist">> {
  if (options.length === 1) return { status: "detected", search: options[0]?.[0] };
  const hints = options.map(([, hint]) => hint);
  const canAssist = hints.length > 1 && new Set(hints).size === hints.length;
  if (assist && canAssist && !signal.aborted) {
    const slot = await chooseForm(hints, signal);
    const search = slot === null ? undefined : options[slot]?.[0];
    if (search) return { status: "assisted", search };
  }
  return { status: "manual", canAssist };
}

export async function detectSite(
  origin: string,
  signal: AbortSignal,
  assist: boolean,
): Promise<Inspection> {
  const fallback = new URL(origin).hostname.slice(0, 48);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
  const home = await readPublic(origin + "/", deadline, "html");
  if (!home || deadline.aborted) return { origin, name: fallback, status: "unavailable" };

  const nodes = Array.from(elements(parse(new TextDecoder().decode(home.bytes))));
  const site = nodes.find(
    (el) => el.tagName === "meta" && attr(el, "property").toLowerCase() === "og:site_name",
  );
  const head = nodes.find((el) => el.tagName === "head");
  const title = nodes.find((el) => el.tagName === "title" && el.parentNode === head);
  const metadata = site ? attr(site, "content") : "";
  const heading = title ? text(title).split(/[|｜]|\s+[–—-]\s+/u, 2) : [];
  const name = displayName(metadata) ?? heading.map(displayName).find(Boolean) ?? fallback;
  const baseTag = nodes.find((el) => el.tagName === "base" && attr(el, "href"));
  const base = URL.parse(baseTag ? attr(baseTag, "href") : "", home.url);
  if (base?.origin !== origin || base.username || base.password)
    return { origin, name, status: "manual" };

  let iconUrl: string | undefined;
  for (const node of nodes) {
    if (
      node.tagName !== "link" ||
      !attr(node, "href") ||
      !/(?:^|\s)(?:icon|apple-touch-icon)(?:\s|$)/iu.test(attr(node, "rel"))
    )
      continue;
    const url = URL.parse(attr(node, "href"), base);
    if (url?.origin !== origin || url.username || url.password || /\.svg$/iu.test(url.pathname))
      continue;
    const href = origin + url.pathname;
    if (/\.png$/iu.test(url.pathname) || attr(node, "type").toLowerCase() === "image/png") {
      iconUrl = href;
      break;
    }
    iconUrl ??= href;
  }
  const [icon, result] = await Promise.all([
    favicon(origin, iconUrl, deadline),
    identifySearch(searchForms(nodes, base, home.url), assist, deadline),
  ]);
  return { origin, name, icon, ...result };
}
