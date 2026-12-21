import { expect, it } from "vitest";
import { rankingQuality, rankingScoreLifetime } from "../../../domain/recommend/quality";
import { updateProfile } from "../../../domain/taste/profile";
import { parseLineup } from "../../../integrations/anilist/client";
import fall from "../../../../tests/fixtures/discover/fall.json";
import { audiencePreview } from "./audience";
import { comparisonBallots } from "./inputs";
import { projectEdition } from "./project-edition";
import { selectionOrders } from "./simultaneous-selection";
import { freeze, prepare, readFrozen } from "./snapshot";

const cutoff = Date.UTC(2026, 8, 1);
const rating = { mean: 9.2, votes: 25000, at: cutoff - 3_600_000 };
function publication() {
  const base = parseLineup(fall).media[0];
  if (!base) throw Error("Missing release");
  const releases = [1, 2, 3, 4, 5, 6, 7].map((id) => ({
    ...base,
    id,
    genres: [String(id)],
    features: {},
    quality: id === 7 ? 45 : 70 + id,
    popularity: 100,
  }));
  const catalog = [{ ...base, id: 8 }, ...releases];
  return {
    catalog,
    mapping: new Map(catalog.map(({ id }) => [id, { tmdbId: id === 8 ? 7 : id, season: 1 }])),
    pool: releases.map((c) => ({
      ...c,
      recommendedBy: null,
      ...(c.id === 7 && {
        rankingMal: rating,
        rankingQuality: rankingQuality(rating.mean, rating.votes),
      }),
    })),
    profile: updateProfile(undefined, [], cutoff),
    reserved: new Set<number>(),
    dismissed: new Set([8]),
    stale: [],
    library: [],
    context: { "Tag: Quiet": 1 },
    publishedAt: cutoff + 1,
    connections: new Map<number, "finished">(),
  };
}

it("keeps the offered edition's raw score while rebuilding the verified local and model signal", async () => {
  const snapshot = projectEdition(publication());
  expect(snapshot.candidates.find((c) => c.id === 7)).toMatchObject({ quality: 45, mal: rating });
  expect(snapshot.candidates.filter((c) => c.mal).map((c) => c.id)).toEqual([7]);
  const saved = freeze([snapshot]);
  expect(readFrozen(JSON.stringify(saved))).toEqual(saved);
  const [ballot] = await comparisonBallots(saved);
  // With no personal fit the highest quality title earns the wildcard slot.
  expect(saved.slots[0]?.[5]).toBe(7);
  expect(ballot?.input.candidates[5]?.quality).toBe(rankingQuality(rating.mean, rating.votes));
  expect(JSON.stringify(ballot?.input)).not.toMatch(/votes|mal|rating|mean/i);
});
it("keeps older ratings observation-only and evaluates audience alternatives independently", async () => {
  const current = projectEdition(publication());
  const older = { ...current };
  delete older.qualityPolicy;
  const historical = freeze([older]);
  const live = freeze([current]);
  expect(historical.slots[0]?.[6]).toBe(7);
  expect(live.slots).not.toEqual(historical.slots);
  expect(selectionOrders(prepare(current)).audience).toEqual(
    selectionOrders(prepare(older)).audience,
  );
  expect(await audiencePreview(live)).toEqual(await audiencePreview(historical));
});

it.each([cutoff + 1, cutoff - rankingScoreLifetime])(
  "rejects out-of-window observations at %i",
  (at) => {
    const s = projectEdition(publication());
    const c = s.candidates.find((c) => c.id === 7);
    if (!c) throw Error("Missing title");
    c.mal = { ...rating, at };
    expect(() => freeze([s])).toThrow();
  },
);

it("rejects changed live scores before constructing counterfactuals", async () => {
  const saved = freeze([projectEdition(publication())]);
  const c = saved.cases[0]?.candidates.find((candidate) => candidate.mal);
  if (!c?.mal) throw Error("Missing observation");
  c.mal.mean = 8.5;
  await expect(audiencePreview(saved)).rejects.toThrow("Changed snapshot");
});

it("rejects an observation assigned to a release outside the eligible pool", () => {
  const saved = projectEdition(publication());
  saved.library = [7];
  expect(() => freeze([saved])).toThrow("Invalid ranking observation");
});
