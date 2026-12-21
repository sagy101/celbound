import { expect, it } from "vitest";
import { providerSearch } from "./provider-search";

const netflix = { id: 8, name: "Netflix" };
const target = { title: "Delicious in Dungeon", season: 1, episode: 7 };

it.each([
  { ...netflix, domain: "netflix.com" },
  { id: 119, name: "Amazon Prime Video", domain: "primevideo.com" },
  { id: 283, name: "Crunchyroll", domain: "crunchyroll.com" },
])("scopes the Google query and accessible action to $name", ({ id, name, domain }) => {
  const result = providerSearch({ id, name }, target);
  if (!result) throw Error("Missing episode search");
  const url = new URL(result.href);
  expect(url.origin + url.pathname).toBe("https://www.google.com/search");
  expect([...url.searchParams]).toEqual([
    ["q", `site:${domain} "Delicious in Dungeon" "season 1" "episode 7"`],
  ]);
  expect(result.label).toBe(
    "Search Google for Delicious in Dungeon, season 1 episode 7 on " + name,
  );
});

it("encodes Unicode and punctuation without exposing unrelated fields or changing offsets", () => {
  const service = { ...netflix, domain: "other.invalid", logo: "private.png" };
  const selected = {
    title: '  月 & "雨" #3? + 50%  ',
    season: 2,
    episode: 13,
    country: "JP",
    watched: true,
    services: [8, 119],
    showId: 120,
  };
  const search = providerSearch(service, selected);
  if (!search) throw Error("Missing episode search");
  const url = new URL(search.href);
  expect(url.hash).toBe("");
  expect([...url.searchParams]).toEqual([
    ["q", 'site:netflix.com "月 & 雨 #3? + 50%" "season 2" "episode 13"'],
  ]);
  expect(search.label).toBe(
    'Search Google for 月 & "雨" #3? + 50%, season 2 episode 13 on Netflix',
  );
});

it.each([
  { id: 8, name: "Crunchyroll" },
  { id: 999, name: "Netflix" },
  { id: 119, name: "Crunchyroll Amazon Channel" },
  { id: 283, name: "" },
])("omits an unverified provider %j", (service) => {
  expect(providerSearch(service, target)).toBeUndefined();
});

it.each([
  { title: "   " },
  { title: '""' },
  { season: 0 },
  { season: 1.2 },
  { episode: 0 },
  { episode: -1 },
  { episode: Number.NaN },
  { episode: Number.MAX_SAFE_INTEGER + 1 },
])("omits an unusable episode target %j", (fields) => {
  expect(providerSearch(netflix, { ...target, ...fields })).toBeUndefined();
});

it("ignores leftover episode coordinates in a series-only search", () => {
  const query = providerSearch(netflix, { ...target, seriesOnly: true });
  if (!query) throw Error("Missing series search");
  const url = new URL(query.href);
  expect(url.searchParams.get("q")).not.toMatch(/season|episode/);
});
