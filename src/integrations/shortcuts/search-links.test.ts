import { parse } from "parse5";
import { expect, it } from "vitest";
import { elements } from "./html";
import { searchForms } from "./search-forms";

const base = new URL("https://inkwell.example/");
const samples = `<form><input type="text" placeholder="Search shows"></form>
  <a href="/search?q=Tin Moon">Tin Moon</a>
  <a href="/search?q=Red+Sky"><b>Red Sky</b></a>`;

function targets(markup: string) {
  return searchForms([...elements(parse(markup))], base, base.href).map(([target]) => target);
}

it("learns a single template from distinct, labeled searches beside an unnamed input", () => {
  expect(targets(samples)).toEqual([base.origin + "/search?q={query}"]);
});

it("resolves localized relative links, HTML entities and encoded titles", () => {
  const html = `<a href="ja/find/?keyword=%E6%9C%88">月</a>
    <a href="ja/find/?keyword=Tin%20%26%20Sky">Tin &amp; Sky</a>`;
  expect(targets(html)).toEqual([base.origin + "/ja/find/?keyword={query}"]);
});

it("preserves explicit form or structured search choices", () => {
  const form = '<form action="/catalog"><input type="search" name="term"></form>';
  const ld = `<script type="application/ld+json">
    {"@type":"WebSite","potentialAction":{"@type":"SearchAction","target":"/?s={query}"}}
  </script>`;
  expect(targets(form + samples)).toEqual([base.origin + "/catalog?term={query}"]);
  expect(targets(ld + samples)).toEqual([base.origin + "/?s={query}"]);
  expect(targets(form + ld + samples)).toHaveLength(2);
});

it.each([
  ["multiple routes", samples + '<a href="/find?q=Night">Night</a>'],
  ["different fields", samples.replace("q=Tin", "query=Tin")],
  ["hidden sample", samples.replace("<a ", "<a hidden ")],
  ["duplicate value", samples.replaceAll("Tin Moon", "red sky")],
  ["unrelated label", samples.replace(">Tin Moon", ">Other")],
  ["fragment", samples.replace("q=Tin Moon", "q=Tin Moon#tab")],
  ["extra parameter", samples.replace("q=Tin Moon", "q=Tin Moon&amp;token=demo")],
  ["duplicate field", samples.replace("q=Tin Moon", "q=Tin Moon&amp;q=Tin Moon")],
  ["wrong route", samples.replaceAll("/search?", "/actors?")],
  ["unrecognized field", samples.replaceAll("q=", "mail=")],
  ["external host", samples.replaceAll("/search?", "//away.example/search?")],
  ["userinfo", samples.replaceAll("/search?", "//user@inkwell.example/search?")],
  ["private path", samples.replaceAll("/search?", "/private/search?")],
])("does not infer a search from %s", (_, markup) => {
  expect(targets(markup)).toEqual([]);
});
