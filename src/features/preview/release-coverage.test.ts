import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { releaseCoverage } from "./release-coverage";
import fall from "../../../tests/fixtures/discover/fall.json";

function catalog() {
  const media = Array.from({ length: 10 }, (_, i) => ({
    ...fall.data.Page.media[0],
    id: 100 + i,
    idMal: 50 + i,
    format: "TV",
    title: { english: "Rainfall", romaji: "Ame Season 2" },
    startDate: { year: 2026, month: 10, day: 2 },
  }));
  const mapping = media.slice(1).map(({ id, idMal }) => ({
    anilist_id: id,
    mal_id: idMal,
    themoviedb_id: { tv: id + 100 },
    season: { tmdb: 2 },
  }));
  const contested = mapping[0];
  if (!contested) throw Error("Missing fixture");
  mapping.push({ ...contested, themoviedb_id: { tv: 999 } });
  const pages = [media.slice(0, 5), media.slice(5)].map((rows, index) => ({
    data: { Page: { pageInfo: { hasNextPage: index === 0 }, media: rows } },
  }));
  const score = {
    id: 52,
    title: "Ame S2",
    alternative_titles: { en: "Rainfall" },
    media_type: "tv",
    start_date: "2026-10-02",
    mean: 8.12,
    num_scoring_users: 15,
  };
  return {
    pages,
    mapping,
    observations: [
      { requested: 52, response: score },
      { requested: 53, response: { ...score, id: 53, title: "Ame S1 (Part 2)" } },
      { requested: 54, response: { ...score, id: 54, mean: null, num_scoring_users: 0 } },
      { requested: 55, response: null },
      { requested: 56, response: { ...score, id: 56, mean: 77 } },
      { requested: 57, response: { ...score, id: 15 } },
      { requested: 58, response: { ...score, id: 58, media_type: "special" } },
    ],
  };
}

function report(input: ReturnType<typeof catalog>) {
  const run = spawnSync(
    process.execPath,
    ["node_modules/jiti/lib/jiti-cli.mjs", "scripts/eval-discover.ts", "--release-coverage"],
    { input: JSON.stringify(input), encoding: "utf8", env: {}, timeout: 10000 },
  );
  expect(run.stdout + run.stderr).not.toMatch(/Ame|Rainfall|8\.12/);
  return run;
}

it("reconciles release mappings and observed scores independently of source order", () => {
  const data = catalog();
  for (let pass = 0; pass < 2; pass++) {
    expect(releaseCoverage(JSON.stringify(data))).toEqual({
      releases: 10,
      missing: 1,
      conflict: 1,
      candidates: 8,
      ratings: { unobserved: 1, unavailable: 1, invalid: 1, mismatch: 3, unscored: 1, verified: 1 },
    });
    data.mapping.reverse();
    data.pages[0]?.data.Page.media.reverse();
    data.observations.reverse();
  }
});

function emptyPage(hasNextPage: boolean) {
  return { data: { Page: { pageInfo: { hasNextPage }, media: [] } } };
}

it.each([0, 1])("rejects an empty nonterminal page at index %i", (index) => {
  const data = catalog();
  data.pages.splice(index, 0, emptyPage(true));
  expect(() => releaseCoverage(JSON.stringify(data))).toThrow(/pagination/);
});

it("keeps short pages followed by an empty terminal page", () => {
  const data = catalog();
  const expected = releaseCoverage(JSON.stringify(data));
  for (const page of data.pages) page.data.Page.pageInfo.hasNextPage = true;
  data.pages.push(emptyPage(false));
  expect(releaseCoverage(JSON.stringify(data))).toEqual(expected);
});

it("accepts matching query evidence without relying on estimated counts", () => {
  const data = catalog();
  const expected = releaseCoverage(JSON.stringify(data));
  for (const [i, page] of data.pages.entries()) {
    const { media, pageInfo } = page.data.Page;
    Object.assign(pageInfo, { currentPage: i + 1, total: 5000, lastPage: 1 });
    for (const item of media) Object.assign(item, { type: "ANIME", isAdult: false });
  }
  expect(releaseCoverage(JSON.stringify(data))).toEqual(expected);
});

it.each([
  { index: 0, currentPage: 3, empty: false },
  { index: 1, currentPage: 3, empty: false },
  { index: 1, currentPage: 1, empty: true },
])("rejects a conflicting page ordinal %j", ({ index, currentPage, empty }) => {
  const data = catalog();
  const page = data.pages[index]?.data.Page;
  if (!page) throw Error("Missing page");
  Object.assign(page.pageInfo, { currentPage });
  if (empty) page.media.length = 0;
  const input = { ...data, observations: [] };
  expect(() => releaseCoverage(JSON.stringify(input))).toThrow(/pagination/);
});

it.each([false, true])("limits each seasonal page to 50 releases, continuing %s", (more) => {
  const data = catalog();
  const media = data.pages.flatMap((page) => page.data.Page.media);
  const sample = media[0];
  if (!sample) throw Error("Missing release");
  const pages = [{ data: { Page: { pageInfo: { hasNextPage: more }, media } } }];
  if (more) pages.push(emptyPage(false));
  const input = { ...data, pages };
  for (let i = media.length; i < 50; i++) media.push({ ...sample, id: 100 + i, idMal: 50 + i });
  expect(releaseCoverage(JSON.stringify(input)).releases).toBe(50);
  media.push({ ...sample, id: 150, idMal: 100 });
  expect(() => releaseCoverage(JSON.stringify(input))).toThrow(/seasonal/);
});

it.each([{ type: "MANGA" }, { isAdult: true }])(
  "rejects a verified candidate that contradicts the query %j",
  (metadata) => {
    const data = catalog();
    const verified = data.pages[0]?.data.Page.media[2];
    if (!verified) throw Error("Missing verified candidate");
    Object.assign(verified, metadata);
    expect(() => releaseCoverage(JSON.stringify(data))).toThrow(/seasonal/);
  },
);

it("refuses repeated or unaccounted observations and incomplete or repeated pages", () => {
  const data = catalog();
  const [first, last] = data.pages;
  if (!first || !last) throw Error("Missing seasonal pages");
  for (const invalid of [
    { ...data, observations: data.observations.concat(data.observations) },
    { ...data, observations: [{ requested: 999, response: null }] },
    { ...data, pages: [first, first, last] },
    { ...data, pages: [{ ...first, errors: [{ message: "Partial response" }] }, last] },
    {
      ...data,
      pages: data.pages.map(({ data: { Page } }) => ({
        data: { Page: { ...Page, pageInfo: { hasNextPage: true } } },
      })),
    },
  ]) {
    expect(() => releaseCoverage(JSON.stringify(invalid))).toThrow();
  }
});

it("prints only totals on success and withholds partial results on errors", () => {
  const data = catalog();
  const result = report(data);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual(releaseCoverage(JSON.stringify(data)));
  data.pages.pop();
  const rejected = report(data);
  expect(rejected.status).toBe(1);
  expect(rejected.stdout).toBe("");
}, 20000);
