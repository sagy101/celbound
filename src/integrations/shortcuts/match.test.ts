import { describe, beforeEach, expect, it, vi } from "vitest";
import type { Shortcut } from "../../lib/shortcut";
import { readPublic } from "./http";
import { matchEpisode } from "./match";

vi.mock("./http", () => ({ readPublic: vi.fn() }));

const origin = "https://lantern.example";
const service: Shortcut = {
  id: "c4ad7ef4-0c0b-40b3-835a-fbbb19d4b517",
  origin,
  name: "Paper lantern",
  mode: "title",
  search: origin + "/find?q={query}",
};
const target = { title: "Cloud & Tides", season: 2, episode: 3, name: "Third Light" };
const search = "/find?q=Cloud%20%26%20Tides";
const title = "<h1>Cloud &amp; Tides</h1>";
const season = "<h1>Cloud &amp; Tides — Season 02</h1>";
const episode = "<h1>Cloud &amp; Tides — S02E03: Third Light</h1>";
const signal = new AbortController().signal;
const pages = new Map<string, string>();
function link(path: string, label: string) {
  return '<a href="' + path + '">' + label + "</a>";
}
function ld(data: object) {
  return '<script type="application/ld+json">' + JSON.stringify(data) + "</script>";
}
const series = link("/show", "Cloud &amp; Tides");
const detail = link("/episode", "S2 E3");
beforeEach(() => {
  pages.clear();
  vi.mocked(readPublic)
    .mockReset()
    .mockImplementation((url) => {
      const page = pages.get(url.replace(origin, ""));
      return Promise.resolve(
        page === undefined
          ? null
          : { url, bytes: new TextEncoder().encode(page), type: "text/html" },
      );
    });
});

it("opens the verified episode, skipping a sequel and following a separate season page", async () => {
  pages.set(search, link("/other", "Cloud &amp; Tides Returns") + series);
  pages.set("/show", title + link("/one", "Season 1") + link("/two", "Season 2"));
  pages.set("/two", season + link("/special", "Episode 3.5") + link("/episode", "Episode 03"));
  pages.set("/episode", episode);
  const result = await matchEpisode(service, target, signal);
  expect(result).toMatchObject({ kind: "episode", links: [{ href: origin + "/episode" }] });
  expect(vi.mocked(readPublic).mock.calls.map(([url]) => url)).toEqual(
    [search, "/show", "/two", "/episode"].map((path) => origin + path),
  );
});

it("requires explicit coordinates, including the season, and respects a non-Latin title", async () => {
  pages.set("/find?q=%E6%98%9F", "<a href=/episode>星 2x03</a>");
  pages.set("/episode", "<h1>星 Season 2 Episode 3</h1>");
  expect(await matchEpisode(service, { ...target, title: "星" }, signal)).toMatchObject({
    kind: "episode",
  });
});

it("reads structured series lists and verifies episode metadata independently", async () => {
  const show = { "@type": "TVSeries", name: target.title };
  const second = { "@type": "TVSeason", seasonNumber: "02" };
  const entry = { "@type": "TVEpisode", episodeNumber: 3, url: "/episode" };
  pages.set(
    search,
    ld({ "@type": "ItemList", itemListElement: [{ item: { ...show, url: "/show" } }] }),
  );
  pages.set("/show", ld({ ...show, containsSeason: [{ ...second, episode: [entry] }] }));
  pages.set(
    "/episode",
    ld({
      "@graph": [
        { "@type": "WebPage", mainEntity: { ...entry, partOfSeason: second, partOfSeries: show } },
      ],
    }),
  );
  expect(await matchEpisode(service, target, signal)).toMatchObject({
    kind: "episode",
    links: [{ href: origin + "/episode" }],
  });
});

it.each([
  "Cloud &amp; Tides: S02E30",
  "Cloud &amp; Tides: S02E03.5",
  "Cloud &amp; Tides: S12E03",
  "Cloud &amp; Tides: Season 2 Episode 3-4",
  "Cloud &amp; Tides: Episode 03",
  "Cloud &amp; Tides Redux: S02E03",
  "Sign in",
])("never upgrades a mismatched result to an episode for %s", async (label) => {
  pages.set(search, series);
  pages.set("/show", title + detail);
  pages.set("/episode", "<h1>" + label + "</h1>");
  expect(await matchEpisode(service, target, signal)).toMatchObject({
    kind: "series",
    links: [{ href: origin + "/show" }],
  });
});

it("rejects conflicting primary metadata even when the heading matches", async () => {
  pages.set(search, link("/episode", "Cloud &amp; Tides S2E3"));
  pages.set(
    "/episode",
    episode +
      ld({
        "@type": "TVEpisode",
        partOfSeason: { seasonNumber: 1 },
        episodeNumber: 3,
        partOfSeries: { name: target.title },
      }),
  );
  expect(await matchEpisode(service, target, signal)).toBeNull();
});

it("keeps a series-only request at series level even if there are episode links", async () => {
  pages.set(search, series);
  pages.set("/show", title + detail);
  expect(await matchEpisode(service, { title: target.title }, signal)).toMatchObject({
    kind: "series",
  });
  expect(readPublic).toHaveBeenCalledTimes(2);
});

it("offers up to three choices instead of silently accepting the first of several editions", async () => {
  pages.set(
    search,
    Array.from({ length: 8 }, (_, i) => link("/edition/" + String(i), target.title)).join(""),
  );
  for (let i = 0; i < 8; i++) pages.set("/edition/" + String(i), title);
  const result = await matchEpisode(service, target, signal);
  expect(result?.kind).toBe("choices");
  expect(result?.links).toHaveLength(3);
  expect(vi.mocked(readPublic).mock.calls.length).toBeLessThanOrEqual(6);
});

it("refuses unsafe links and does not expand episode numbers from other shows", async () => {
  pages.set(
    search,
    [
      "//elsewhere.example/",
      "https://person@lantern.example/",
      "javascript:void(0)",
      "/goto?next=https://elsewhere.example/",
      "#skip",
    ]
      .map((path) => link(path, target.title))
      .join("") + link("/unknown", "Episode 3"),
  );
  expect(await matchEpisode(service, target, signal)).toBeNull();
  expect(readPublic).toHaveBeenCalledTimes(1);
});

it("deduplicates links, rejects season mismatches and stops when cancelled", async () => {
  pages.set(search, series + series);
  pages.set("/show", title + link("/other", "Season 3"));
  expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
  const stop = new AbortController();
  stop.abort();
  expect(await matchEpisode(service, target, stop.signal)).toBeNull();
  expect(readPublic).toHaveBeenCalledTimes(2);
});

it("uses trusted aliases only after a miss and verifies the exact series on the detail page", async () => {
  pages.set(search, link("/noise", "Cloud Revisited"));
  pages.set("/find?q=Hoshi", link("/alt", "Hoshi"));
  pages.set("/alt", "<h1>Hoshi</h1>" + detail);
  pages.set("/episode", "<h1>Hoshi S02E03</h1>");
  expect(await matchEpisode(service, { ...target, aliases: ["Hoshi"] }, signal)).toMatchObject({
    kind: "episode",
  });
});

it("offers a distinctive episode name with changed numbering only as an explicit numbered choice", async () => {
  pages.set(search, series);
  pages.set("/show", title + link("/shift", "Third Light!"));
  pages.set("/shift", "<h1>Cloud &amp; Tides S01E15: Third Light!</h1>");
  const result = await matchEpisode(service, target, signal);
  expect(result?.kind).toBe("choices");
  expect(result?.links[0]?.label).toContain("S01E15");
  expect(await matchEpisode(service, { ...target, repeatedName: true }, signal)).toMatchObject({
    kind: "series",
  });
  pages.set("/shift", "<h1>Other Show S01E15: Third Light!</h1>");
  expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
});

it("does not cross episodes when names repeat in the service list", async () => {
  pages.set(search, series);
  pages.set("/show", title + link("/a", "Third Light!") + link("/b", "Third Light"));
  pages.set("/a", "<h1>Cloud &amp; Tides S01E15: Third Light!</h1>");
  pages.set("/b", "<h1>Cloud &amp; Tides S01E16: Third Light</h1>");
  expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
});

it("refuses exact numbering if structured episode names conflict", async () => {
  pages.set(search, link("/episode", "Cloud &amp; Tides S2E3"));
  pages.set(
    "/episode",
    episode +
      ld({
        "@type": "TVEpisode",
        name: "A different edition",
        seasonNumber: 2,
        episodeNumber: 3,
        partOfSeries: { name: target.title },
      }),
  );
  expect(await matchEpisode(service, target, signal)).toBeNull();
});

it("checks duplicate series before exploring nested episode links", async () => {
  pages.set(search, series + link("/adaptation", target.title));
  pages.set("/show", title + detail);
  pages.set("/episode", episode);
  pages.set("/adaptation", title + link("/second", "S02E03"));
  const result = await matchEpisode(service, target, signal);
  expect(result?.kind).toBe("choices");
  expect(result?.links.map((row) => row.href)).toEqual([origin + "/show", origin + "/adaptation"]);
  expect(readPublic).toHaveBeenCalledTimes(3);
});

it("refuses an alternate episode even when the catalogue name is generic", async () => {
  pages.set(search, series);
  pages.set("/show", title + detail);
  pages.set("/episode", "<h1>Cloud &amp; Tides S02E03: Recap</h1>");
  expect(await matchEpisode(service, { ...target, name: "Pilot" }, signal)).toMatchObject({
    kind: "series",
  });
});

it("rejects a matching page title when the visible episode coordinates disagree", async () => {
  pages.set(search, series);
  pages.set("/show", title + detail);
  pages.set("/episode", "<title>Cloud &amp; Tides S02E03</title><h1>Cloud &amp; Tides S02E30</h1>");
  expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
});

it("does not resolve a conflicting structured series when the heading reports a matching episode", async () => {
  pages.set(search, series);
  pages.set("/show", title + detail);
  pages.set("/episode", episode + ld({ "@type": "TVSeries", name: "Cloud & Tides Returns" }));
  expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
});

it("distinguishes competing editions by publication year when available", async () => {
  pages.set(search, series + link("/adaptation", target.title));
  pages.set(
    "/show",
    title + ld({ "@type": "TVSeries", name: target.title, datePublished: "2012-01-01" }),
  );
  pages.set(
    "/adaptation",
    title + ld({ "@type": "TVSeries", name: target.title, datePublished: "2024" }),
  );
  const result = await matchEpisode(service, target, signal);
  expect(result?.links.map((row) => row.label)).toEqual([
    target.title + " (2012)",
    target.title + " (2024)",
  ]);
});

it("disambiguates identical choice labels without exposing URLs or arbitrary path text", async () => {
  pages.set(
    search,
    link("/editions/147/secret-like-fragment", target.title) +
      link("/editions/190/other", target.title),
  );
  pages.set("/editions/147/secret-like-fragment", title);
  pages.set("/editions/190/other", title);
  const result = await matchEpisode(service, target, signal);
  expect(result?.links.map((row) => row.label)).toEqual([
    target.title + " · #147",
    target.title + " · #190",
  ]);
});

// Reconstructed from observed public page structures. All titles, IDs,
// routes and branding are fictional. Keep synthetic boundary cases separate.
describe("public catalogue and viewing page structures", () => {
  it("uses a trusted local title to find a broadcaster schedule among specials", async () => {
    const local = "雲と潮";
    pages.set(search, "<p>0</p>");
    pages.set(
      "/find?q=" + encodeURIComponent(local),
      link("/bonus", local + " 番外編") +
        link("/story", '<img loading="lazy" alt="' + local + '">') +
        link("/story", "<h3>" + local + "</h3>") +
        link("/story", "<dl><dt>12時</dt></dl>"),
    );
    pages.set(
      "/story",
      "<title>" + local + " | 灯台 - 放送</title><h1>" + local + "</h1><div>第30話</div>",
    );
    expect(await matchEpisode(service, { ...target, aliases: [local] }, signal)).toMatchObject({
      kind: "series",
      links: [{ href: origin + "/story" }],
    });
    expect(readPublic).toHaveBeenCalledTimes(3);
  });
  it("recognizes an index and title-first detail page, never relying on a URL slug alone", async () => {
    pages.set(search, series);
    pages.set("/show", title + link("/show/episodes", "View full episode list"));
    pages.set(
      "/show/episodes",
      "<title>Cloud &amp; Tides - Episode List | Shelf</title>" +
        link("/episodes/11/cloud-2x03-third-light", "Third Light"),
    );
    pages.set(
      "/episodes/11/cloud-2x03-third-light",
      "<title>Third Light - Cloud &amp; Tides 2x03 | Shelf</title><h1>Third Light</h1>",
    );
    expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "episode" });
    pages.set("/episodes/11/cloud-2x03-third-light", "<h1>Unrelated S02E03</h1>");
    expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
  });

  it("finds a broadcaster's exact series among sequels, leaving unroutable episode cards alone", async () => {
    const broadcaster = { ...service, search: origin + "/?s={query}" };
    pages.set(
      "/?s=Cloud%20%26%20Tides",
      link("/series/third", "Cloud &amp; Tides 3") +
        link("/news/art", "Cloud &amp; Tides Collaboration") +
        link("/series/second", "Cloud &amp; Tides 2") +
        link("/series/original", "<img alt='Cloud &amp; Tides'>") +
        link("/series/original", "Cloud &amp; Tides") +
        link("/episodes/all", "Episodes"),
    );
    pages.set(
      "/series/original",
      "<title>Cloud &amp; Tides |</title><h1>Episodes</h1><div>#3 Third Light</div><h1>Characters</h1>",
    );
    expect(await matchEpisode(broadcaster, target, signal)).toMatchObject({
      kind: "series",
      links: [{ href: origin + "/series/original" }],
    });
    expect(readPublic).toHaveBeenCalledTimes(2);
  });

  it.each([
    '<meta property="og:site_name" content="Lantern"><title>Lantern: Watch</title>',
    '<title>灯台｜ホーム</title><link rel="icon" href="/icon.ico">',
    '<title>Lantern</title><a href="/en/calendar"></a>',
  ])("leaves script-only viewing pages on search without executing scripts", async (markup) => {
    pages.set(search, markup + "<script>document.write('" + series + "')</script>");
    expect(await matchEpisode(service, target, signal)).toBeNull();
    expect(readPublic).toHaveBeenCalledTimes(1);
  });
});

it("does not downgrade a wrong episode URL to a series destination", async () => {
  pages.set(search, series);
  pages.set("/show", title + detail);
  pages.set("/episode", title + "<p>Return to the catalogue</p>");
  expect(await matchEpisode(service, target, signal)).toEqual({
    kind: "series",
    links: [{ href: origin + "/show", label: target.title }],
  });
});

it("does not let a matching heading override conflicting episode metadata without a series", async () => {
  pages.set(search, series);
  pages.set("/show", title + detail);
  pages.set("/episode", episode + ld({ "@type": "TVEpisode", seasonNumber: 2, episodeNumber: 8 }));
  expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
});

it("keeps an incomplete duplicate result unresolved", async () => {
  pages.set(search, series + link("/version/b", target.title));
  pages.set("/show", title + detail);
  pages.set("/episode", episode);
  expect(await matchEpisode(service, target, signal)).toBeNull();
});

it.each([
  "Episode 4: A Stranger",
  "Another Story",
  "Cloud &amp; Tides (Remake)",
  "Cloud &amp; Tides Episode 4",
  "Merchandise for Cloud &amp; Tides S2E3",
  "S2E3: Different Name",
])("does not certify an episode when its visible heading conflicts (%s)", async (label) => {
  pages.set(search, series);
  pages.set("/show", title + detail);
  pages.set("/episode", "<title>Cloud &amp; Tides S2E3</title><h1>" + label + "</h1>");
  expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
});

it.each([
  { "@type": "TVEpisode", episodeNumber: 4 },
  { "@type": "TVEpisode", seasonNumber: 5 },
  { "@type": "TVEpisode", name: "Remake", episodeNumber: 3 },
  { "@type": "TVSeason", seasonNumber: 3 },
])("blocks contradictory partial episode metadata %o", async (row) => {
  pages.set(search, series);
  pages.set("/show", title + detail);
  pages.set("/episode", episode + ld({ ...row, partOfSeries: { name: target.title } }));
  expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
});

it.each(["https://others.example/episode", "/another"])(
  "does not treat related structured content at %s as the primary page",
  async (id) => {
    pages.set(search, series);
    pages.set("/show", title + detail);
    const related = {
      "@type": "TVEpisode",
      "@id": id,
      seasonNumber: 2,
      episodeNumber: 3,
      name: target.name,
      partOfSeries: { name: target.title },
    };
    pages.set("/episode", ld({ "@graph": [{ "@type": "WebPage", name: "Unrelated" }, related] }));
    expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
  },
);

it("does not ignore conflicting episode numbers after a brand separator", async () => {
  pages.set(search, series);
  pages.set("/show", title + detail);
  pages.set("/episode", "<title>Cloud &amp; Tides S2E3 | Episode 34</title>");
  expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
});

it("accepts only trusted alternate names even when a result and its detail page use different labels", async () => {
  pages.set(search, link("/show", "雲と潮"));
  pages.set("/show", title + detail);
  pages.set("/episode", "<h1>雲と潮 S02E03</h1>");
  expect(await matchEpisode(service, { ...target, aliases: ["雲と潮"] }, signal)).toMatchObject({
    kind: "episode",
  });
  expect(await matchEpisode(service, target, signal)).toBeNull();
});

it.each(["Product", "NewsArticle", "Book"])("ignores a same-title %s page", async (type) => {
  pages.set(search, series);
  pages.set("/show", title + ld({ "@type": type, name: target.title }));
  expect(await matchEpisode(service, target, signal)).toBeNull();
});

it("abstains when two exact direct matches are listed but only one can be verified", async () => {
  pages.set(
    search,
    link("/episode", target.title + " S2E3") + link("/alternate", target.title + " S2E3"),
  );
  pages.set("/episode", episode);
  expect(await matchEpisode(service, target, signal)).toBeNull();
});

it.each([
  "第4話 Third Light",
  "04. Third Light",
  "S02E04: Third Light",
  "Episode 4: Third Light",
  "S01E03: Third Light",
])("requires agreement before normalizing a visible numbered heading %s", async (heading) => {
  pages.set(search, series);
  pages.set("/show", title + detail);
  pages.set(
    "/episode",
    "<title>Third Light - Cloud &amp; Tides 2x03 | Shelf</title><h1>" + heading + "</h1>",
  );
  expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
});
it.each(["第3話 Third Light", "03. Third Light", "S02E03: Third Light", "Episode 3: Third Light"])(
  "corroborates an exact episode with a matching numbered heading %s",
  async (heading) => {
    pages.set(search, series);
    pages.set("/show", title + detail);
    pages.set(
      "/episode",
      "<title>Third Light - Cloud &amp; Tides 2x03 | Shelf</title><h1>" + heading + "</h1>",
    );
    expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "episode" });
  },
);

it("rejects a numbered card whose episode subtitle contradicts the library", async () => {
  pages.set(search, series);
  pages.set("/show", title + "<p>Season 2</p>" + link("/view?ep=3", "<h3>03. Daybreak</h3>"));
  pages.set("/view?ep=3", "<h1>Watch Cloud &amp; Tides Episode 3</h1>");
  expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
});

it("distinguishes a structured display label on a confirmed edition from a conflicting subtitle", async () => {
  const name = "Cloud & Tides 02";
  pages.set(search, link("/series", "Cloud &amp; Tides 02"));
  pages.set(
    "/series",
    "<h1>Cloud &amp; Tides 02</h1><a href='/series'>Season 2</a>" + link("/play", "Play"),
  );
  pages.set("/play", link("/play?ep=3", "<h3>03. Third Light</h3>"));
  const landing = (caption: string) =>
    "<h1>Watch Cloud &amp; Tides 02 Episode 3</h1>" +
    ld({ "@type": "TVEpisode", name: caption, episodeNumber: 3, partOfSeries: { name } });
  pages.set("/play?ep=3", landing(name + " - Episode 3"));
  expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "episode" });
  pages.set("/play?ep=3", landing("Fourth Light"));
  expect(await matchEpisode(service, target, signal)).toMatchObject({ kind: "series" });
});

it.each([
  ["Cloud &amp; Tides", "Clo<em>ud</em><br>&amp;\n Tides"],
  ["Moon Cove", "ＭＯＯＮ<br/>Co<strong>ve</strong>"],
  ["Moon Cove", "  Moon\n\tCove "],
])("matches %s across visible line breaks and inline styling in %s", async (plain, label) => {
  pages.set(search, link("/episode", label + " S02E03"));
  pages.set("/episode", "<h1>" + plain + " S02E03: Third<br>Light</h1>");
  expect(await matchEpisode(service, { ...target, aliases: ["Moon Cove"] }, signal)).toMatchObject({
    kind: "episode",
    links: [{ href: origin + "/episode" }],
  });
});

it("does not fuse two words across a forced break into another series", async () => {
  pages.set("/find?q=Mooncove", link("/episode", "Moon<br>Cove S02E03"));
  pages.set("/episode", "<h1>Moon<br>Cove S02E03</h1>");
  expect(await matchEpisode(service, { ...target, title: "Mooncove" }, signal)).toBeNull();
});
