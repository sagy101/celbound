import type { DefaultTreeAdapterTypes as Tree } from "parse5";
import { z } from "zod";
import { learnSearch } from "../../lib/shortcut-input";
import { attr, elements } from "./html";
import { jsonLd } from "./json-ld";
import { linkedSearch } from "./search-links";

const actionSchema = z.object({
  "@type": z.literal("SearchAction"),
  target: z.union([z.string(), z.object({ urlTemplate: z.string() })]),
});
const website = z.object({
  "@type": z.literal("WebSite"),
  potentialAction: z.union([actionSchema, z.array(actionSchema)]),
});

function* structuredSearch(script: Tree.Element, base: URL) {
  for (const item of jsonLd(script)) {
    const site = website.safeParse(item);
    if (!site.success) continue;
    for (const { target } of [site.data.potentialAction].flat()) {
      const template = typeof target === "string" ? target : target.urlTemplate;
      const sample = template.replace(/\$?\{(?:search_term_string|query|q)\}/iu, "CelboundTest");
      const url = URL.parse(sample, base);
      if (url) yield url.href;
    }
  }
}

// Hints use a closed vocabulary. Never send the page, address, field names,
// user-entered samples or other text from the site to an external model.
function subject(label: string) {
  if (/\b(?:anime|series|shows?|episodes?)\b/iu.test(label)) return "series";
  if (/\b(?:movies?|films?)\b/iu.test(label)) return "movies";
  if (/\b(?:news|users?|members?|actors?)\b/iu.test(label)) return "other";
  return "general";
}

function formSearch(form: Tree.Element, base: URL, documentUrl: string) {
  const method = attr(form, "method").toLowerCase();
  if (method && method !== "get") return;
  const fields = Array.from(elements(form)).filter((el) => el.tagName === "input");
  if (fields.some((el) => /^(?:password|email|file|tel)$/iu.test(attr(el, "type")))) return;
  const role = attr(form, "role").toLowerCase() === "search";
  const url = URL.parse(attr(form, "action") || documentUrl, base);
  if (!url) return;
  const path = /\bsearch\b/iu.test(url.pathname)
    ? "search"
    : /\bfind\b/iu.test(url.pathname)
      ? "find"
      : "other";
  const inputs = fields.filter((el) => {
    if (el.attrs.some((a) => ["disabled", "form", "readonly"].includes(a.name))) return false;
    if (!/^(?:text|search)?$/iu.test(attr(el, "type"))) return false;
    const key = attr(el, "name");
    return (
      key &&
      (role ||
        path !== "other" ||
        attr(el, "type").toLowerCase() === "search" ||
        /^(?:q|query|keyword|keywords|search|search_query|s)$/iu.test(key) ||
        /\b(?:search|find)\b/iu.test(attr(el, "placeholder")))
    );
  });
  const input = inputs[0];
  if (!input || inputs.length !== 1) return;
  const key = attr(input, "name");
  const kind = attr(input, "type").toLowerCase() === "search" ? "search" : "text";
  const scope = subject(
    [
      url.pathname,
      attr(input, "placeholder"),
      attr(input, "aria-label"),
      attr(form, "aria-label"),
    ].join(" "),
  );
  const field = /^(?:q|s|query|search|keywords?)$/iu.test(key) ? key.toLowerCase() : "other";
  url.search = "";
  url.searchParams.set(key, "CelboundTest");
  const hint = `type=${kind} role=${role ? "search" : "other"} path=${path} subject=${scope} key=${field}`;
  return { sample: url.href, hint };
}

export function searchForms(page: Tree.Element[], base: URL, documentUrl: string) {
  const options = new Map<string, string>();
  function add(sample: string, hint: string) {
    const target = learnSearch(base.origin, sample);
    if (target && !options.has(target)) options.set(target, hint);
  }
  for (const node of page) {
    if (node.tagName === "form") {
      const result = formSearch(node, base, documentUrl);
      if (result) add(result.sample, result.hint);
    } else if (node.tagName === "script") {
      for (const sample of structuredSearch(node, base))
        add(sample, "type=structured role=search path=other subject=general key=other");
    }
    if (options.size > 6) return [];
  }
  if (!options.size) {
    const target = linkedSearch(page, base);
    if (target)
      options.set(target, "type=structured role=search path=other subject=general key=other");
  }
  return Array.from(options);
}
