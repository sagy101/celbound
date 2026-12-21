import { expect, it, vi } from "vitest";
import type { Shortcut } from "../../lib/shortcut";
import { readPublic } from "./http";
import { matchEpisode } from "./match";

vi.mock("./http", () => ({ readPublic: vi.fn() }));

const origin = "https://sunrise.example";
const service: Shortcut = {
  id: "83a9487a-d88e-4173-8f46-5828df726953",
  name: "Sunrise",
  origin,
  mode: "title",
  search: origin + "/find?q={query}",
};
const target = { title: "Juniper", season: 2, episode: 3, name: "Crane at Dawn" };
const search = "/find?q=Juniper";
const show = "<h1>Juniper</h1>";
const season = show + "<p>Season 2</p>";
const selected = show + "<main><span>Episode 3</span></main>";
const detail = "<h1>Juniper S02E03</h1>";
const play = "/play?ep=3";
const seriesResult = { kind: "series", links: [{ href: origin + "/series" }] };

function link(path: string, label: string) {
  return `<a href="${path}">${label}</a>`;
}

async function match(pages: Record<string, string>) {
  vi.mocked(readPublic)
    .mockReset()
    .mockImplementation((url) => {
      expect(new URL(url).origin).toBe(origin);
      const html = pages[url.slice(origin.length)];
      return Promise.resolve(
        html ? { url, type: "text/html", bytes: new TextEncoder().encode(html) } : null,
      );
    });
  return matchEpisode(service, target, new AbortController().signal);
}

function lookup(landing: string, path = play, label = "Episode 3", parent = season) {
  return match({
    [search]: link("/series", "Juniper"),
    "/series": parent + link(path, label),
    [path]: landing,
  });
}

it("matches a visible selected episode on a confirmed release", async () => {
  expect(await lookup(selected)).toMatchObject({
    kind: "episode",
    links: [{ href: origin + play }],
  });
});

const related = "<section><h2>Related</h2><article><span>Episode 3</span></article></section>";
it.each([
  ["no episode", show],
  ["only related content", show + "<main>" + related + "</main>"],
  ["only hidden content", show + "<main><span hidden>Episode 3</span></main>"],
  [
    "a different selection before related content",
    show + "<main><h2>Episode 5: A Straw</h2>" + related + "</main>",
  ],
  ["another season", "<title>Juniper S01E03</title>" + selected],
  ["another subtitle", "<title>Juniper Episode 3 - A Straw</title>" + selected],
  ["another number", "<title>Juniper S02E05</title>" + selected],
  ["another number after a divider", "<title>Juniper | Episode 5</title>" + selected],
  ["a sequel", "<title>Juniper Redux Season 2 Episode 3</title>" + selected],
  ["an unrelated title", "<title>Another Title Season 2 Episode 3</title>" + selected],
  [
    "a conflicting season heading",
    show + "<main><h2>Season 1 Episode 3</h2><span>Episode 3</span></main>",
  ],
])("keeps the verified series if the numbered link shows %s", async (_, html) => {
  expect(await lookup(html)).toMatchObject(seriesResult);
  expect(vi.mocked(readPublic).mock.calls.map(([url]) => url)).toContain(origin + play);
});

it.each([
  ["another season in the URL", "/play?season=1&ep=3", "Episode 3", selected],
  ["a mismatched plain anchor subtitle", play, "Episode 3 - A Straw", selected],
  [
    "another season in the short selector",
    "/episode?s=1&ep=3",
    "Episode 3",
    "<h1>Watch Juniper Episode 3</h1>",
  ],
  [
    "a contradictory anchor without a selector",
    "/episode",
    "Episode 3 - A Straw",
    "<h1>Watch Juniper Episode 3</h1>",
  ],
])("rejects %s despite a matching visible number", async (_, path, label, page) => {
  expect(await lookup(page, path, label)).toMatchObject(seriesResult);
});

it("offers both verified editions with the same numbered title", async () => {
  const name = "Juniper 02";
  const listing = "<h1>Juniper 02</h1><p>Season 2</p>" + link(play, "Episode 3");
  const result = await match({
    [search]: link("/first", name) + link("/second", name),
    "/first": listing,
    "/second": listing,
    [play]: "<h1>Watch Juniper 02 Episode 3</h1>",
  });
  expect(result).toMatchObject({
    kind: "choices",
    links: [{ href: origin + "/first" }, { href: origin + "/second" }],
  });
});

it("never transfers a release ID from an unrelated featured example onto a bare play path", async () => {
  const result = await match({
    [search]: link("/series", "Juniper") + link("/play?id=91&ep=5", "Play episode 5"),
    "/series": season + link("/play", "Play"),
    "/play?id=91&ep=3": selected,
  });
  expect(result).toMatchObject(seriesResult);
  expect(vi.mocked(readPublic).mock.calls.map(([url]) => url)).not.toContain(
    origin + "/play?id=91&ep=3",
  );
});

const marker = "<h2>Season 2</h2>";
const structured =
  '<script type="application/ld+json">' +
  JSON.stringify({
    "@type": "TVEpisode",
    partOfSeries: { name: target.title },
    seasonNumber: 2,
    episodeNumber: 3,
    name: target.name,
  }) +
  "</script>";
it.each([
  ["numbered query", season, play, detail],
  ["single season", show + marker, "/episode", detail],
  ["structured episode", show + marker, "/episode", structured],
  ["multiple seasons", show + "<h2>Season 1</h2>" + marker, "/episode", detail],
  ["opaque identifier", show, "/episode?ep=ed_4", detail],
  ["no parent marker", show, "/episode", detail],
])("preserves independently verified coordinates with %s", async (_, parent, path, page) => {
  expect(await lookup(page, path, "S02E03", parent)).toMatchObject({
    kind: "episode",
    links: [{ href: origin + path }],
  });
});

it.each([
  ["conflicting coordinates", "<title>Juniper S01E04</title><h1>Juniper Episode 3</h1>"],
  ["related recommendations", show + "<main><aside>Other Story</aside>" + related + "</main>"],
  ["a hidden episode", show + "<main><span hidden>Episode 3</span></main>"],
])("explicit anchor coordinates cannot override %s", async (_, page) => {
  expect(await lookup(page, "/episode", "S02E03", show + marker)).toMatchObject(seriesResult);
  expect(vi.mocked(readPublic).mock.calls.map(([url]) => url)).toContain(origin + "/episode");
});
it("does not treat an opaque identifier as independent evidence of the episode", async () => {
  expect(await lookup(selected, "/episode?ep=ed_4", "Episode 3", season)).toMatchObject(
    seriesResult,
  );
});

it.each([
  "<title>Juniper S02E03</title>" +
    show +
    '<main><span aria-current="page">Episode 5</span></main>',
  detail + '<main><span aria-current="page">Episode 5</span></main>',
  detail + "<main><span>Season 1</span></main>",
  "<h1 hidden>Watch Juniper Episode 3</h1>",
  '<div aria-hidden="true">' + detail + "</div>",
  show + "<main><div><h2>Season 1 Episode 5</h2></div><span>Episode 3</span></main>",
  show + '<main><div><span aria-current="page">Episode 5</span></div><span>Episode 3</span></main>',
  show +
    '<main><a aria-current="page" href="/play?ep=4">Episode 4</a><span>Episode 3</span></main>',
])("rejects hidden or contradictory current selections on %s", async (html) => {
  expect(await lookup(html)).toMatchObject(seriesResult);
});
it("accepts matching explicit and active coordinates", async () => {
  expect(
    await lookup(detail + '<main><span aria-current="page">Episode 3</span></main>'),
  ).toMatchObject({ kind: "episode" });
});
