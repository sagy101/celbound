import type { DefaultTreeAdapterTypes as Tree } from "parse5";
import { learnSearch } from "../../lib/shortcut-input";
import { attr, text } from "./html";

function normalized(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

// Some script-driven search boxes publish popular searches as ordinary links.
// Never follow them or retain their values. Keep only a corroborated template.
export function linkedSearch(page: Tree.Element[], base: URL) {
  let template: string | undefined;
  let first: string | undefined;
  let distinct = false;
  for (const node of page) {
    if (node.tagName !== "a" || node.attrs.some((field) => field.name === "hidden")) continue;
    const href = attr(node, "href");
    if (!href || href.length > 2048 || attr(node, "aria-hidden") === "true") continue;
    const url = URL.parse(href, base);
    if (
      url?.origin !== base.origin ||
      url.hash ||
      !/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:search|find)\/?$/iu.test(url.pathname) ||
      url.searchParams.size !== 1
    )
      continue;
    const [field] = url.searchParams;
    if (!field) continue;
    const [key, value] = field;
    const term = normalized(value);
    if (!term || normalized(text(node)) !== term) continue;
    url.searchParams.set(key, "CelboundTest");
    const sample = learnSearch(base.origin, url.href);
    if (!sample) continue;
    if (template && template !== sample) return;
    template = sample;
    first ??= term;
    if (first !== term) distinct = true;
  }
  return distinct ? template : undefined;
}
