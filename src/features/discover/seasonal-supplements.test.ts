import { beforeEach, afterEach, expect, it, vi } from "vitest";
import fall from "../../../tests/fixtures/discover/fall.json";
import { parseLineup } from "../../integrations/anilist/client";
import type { Anime } from "../../integrations/anilist/media";
import { eligibleSupplement } from "./category-quality";
import { makeEdition } from "./edition";
import { selectSeason } from "./season-selection";
import { themes } from "./themes";

beforeEach(() => {
  vi.stubEnv("Claude_API_KEY", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

function show(id: number, safeTags: string[], quality = 70): Anime {
  const sample = parseLineup(fall).media[0];
  if (!sample) throw Error("Missing catalog sample");
  return { ...sample, id, genres: ["Drama"], safeTags, quality, popularity: 100, features: {} };
}

// Drama's ordinary two slots are full. More of the same genre can still
// make a strong match for another category outside the model shortlist.
const opening = [show(1, [], 98), show(2, ["Action"], 96)];
async function edition(extras: Anime[], dismissed: number[] = []) {
  const rows = [...opening, ...extras];
  const mapping = new Map(rows.map(({ id }) => [id, { tmdbId: id + 100, season: 1 }]));
  const weights = { "Tag: Conflict": -5 };
  const draft = await makeEdition(rows, [], [], [], mapping, [], weights, new Set(dismissed));
  const expected = await selectSeason(
    rows.filter((a) => !dismissed.includes(a.id)).map((a) => ({ ...a, recommendedBy: null })),
    weights,
    undefined,
    undefined,
    18,
  );
  expect(draft.picks.map(({ id, why, wildcard }) => ({ id, why, wildcard }))).toEqual(
    expected.picks,
  );
  return draft;
}

it("uses the full catalog for sparse categories without replacing For You or repeating cards", async () => {
  const { categoryPicks } = await edition([
    show(3, ["Action", "Ecchi"], 74),
    show(4, ["Ecchi"], 83),
    show(5, ["Action", "Ecchi"], 72),
    show(6, ["Adventure"], 71),
  ]);
  expect(categoryPicks?.map(({ id }) => id)).toEqual([4, 3, 6]);
  expect(categoryPicks?.find((c) => c.id === 3)).toMatchObject({
    themes: ["Action", "Ecchi"],
    localFill: true,
    wildcard: false,
    why: "74% on AniList",
  });
  expect(categoryPicks?.every((c) => c.localFill && !c.themes?.includes("Drama"))).toBe(true);
  expect(JSON.stringify(categoryPicks)).not.toMatch(/features|recommendedBy|rankingQuality/);
});

it("leaves gaps instead of padding a category with dismissed, weak or conflicting releases", async () => {
  const { categoryPicks } = await edition(
    [
      show(3, ["Romance"], 59),
      { ...show(4, ["Romance"], 85), features: { "Tag: Conflict": 1 } },
      show(5, ["Romance"], 88),
      show(6, ["Romance"], 60),
    ],
    [5],
  );
  expect(categoryPicks?.map(({ id }) => id)).toEqual([6]);
  expect(await edition([show(7, [], 80)])).not.toHaveProperty("categoryPicks");
});

it("can independently fill two slots per named theme outside a full opening", async () => {
  const entries = themes
    .slice(1)
    .flatMap((name, i) => [0, 1, 2].map((j) => show(3 + 3 * i + j, [name])));
  const { categoryPicks, picks } = await edition(entries);
  expect(new Set(categoryPicks?.map((c) => c.tmdbId)).size).toBe(23);
  for (const name of themes.slice(1))
    expect(
      [...picks, ...(categoryPicks ?? [])].filter((c) => c.themes?.includes(name)),
    ).toHaveLength(2);
});

it("uses adjusted MAL quality before AniList and distinguishes unrated from a measured zero", () => {
  const unrated = { ...show(1, [], 0), recommendedBy: null };
  expect(eligibleSupplement(unrated, {})).toBe(true);
  expect(eligibleSupplement({ ...unrated, rankingQuality: 0 }, {})).toBe(false);
  expect(eligibleSupplement({ ...unrated, quality: 90, rankingQuality: 59 }, {})).toBe(false);
  expect(eligibleSupplement({ ...unrated, quality: 45, rankingQuality: 60 }, {})).toBe(true);
});
