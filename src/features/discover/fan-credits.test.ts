import { afterEach, expect, it, vi } from "vitest";
import winter from "../../../tests/fixtures/discover/winter.json";
import { parseLineup } from "../../integrations/anilist/client";
import type { Anime } from "../../integrations/anilist/media";
import { series } from "../show/components/catalog-fixture";
import type { FinishVote, LibraryShow } from "../show/types";
import { makeEdition, type EditionEvidence } from "./edition";

afterEach(() => {
  vi.unstubAllEnvs();
});

async function issue(first = "Cliffhanger", favourite = "Zenith") {
  vi.stubEnv("Claude_API_KEY", "");
  const sample = parseLineup(winter).media[0];
  if (!sample) throw Error("Missing catalog fixture");
  const anime = (id: number): Anime => ({
    ...sample,
    id,
    status: "RELEASING",
    quality: 80,
    genres: ["Genre " + String(id)],
    features: id === 106 ? {} : { "Genre: Mystery": 1 },
    recommendations: [],
    sequelIds: [],
  });
  const current = [103, 104, 107, 102, 105, 101, 106].map(anime);
  const mapping = new Map(current.map(({ id }) => [id, { tmdbId: id + 100, season: 1 }]));
  const votes = new Map<number, FinishVote>();
  const library: LibraryShow[] = [];
  const seeds: Anime[] = [];
  function seed(
    tmdbId: number,
    name: string,
    status: LibraryShow["status"],
    choice: FinishVote["choice"],
    recommendations: number[],
    sequelIds: number[] = [],
  ) {
    const id = seeds.length + 1;
    mapping.set(id, { tmdbId, season: 1 });
    library.push(series(name, { tmdbId, status }));
    votes.set(tmdbId, { choice, revision: id });
    seeds.push({ ...anime(id), recommendations, sequelIds });
  }
  seed(1, "Dropped", "dropped", "up", [101, 105]);
  seed(2, "Watching", "watching", "up", [101, 105]);
  seed(3, "Unrelated", "completed", "up", [108]);
  seed(30, first, "caught-up", "up", [101, 104, 106], [107]);
  seed(20, "Ash", "completed", "down", [102, 103]);
  seed(10, "Rain", "completed", "down", [102, 103]);
  seed(40, "Cloud", "caught-up", "down", [102]);
  seed(25, "Dawn", "completed", null, [101, 104]);
  seed(60, "Amber", "completed", "up", [101, 106, 107]);
  seed(50, favourite, "completed", "up", [101, 106, 107]);
  const observed: EditionEvidence[] = [];
  const draft = await makeEdition(
    current,
    [],
    seeds,
    [],
    mapping,
    library,
    { "Genre: Mystery": 2 },
    new Set(),
    (evidence) => observed.push(evidence),
    votes,
  );
  return { ...draft, evidence: observed[0] };
}

it.each([
  [101, 50, "Zenith"],
  [102, 40, "Cloud"],
  [103, 10, "Rain"],
  [104, 25, "Dawn"],
] as const)("credits the strongest eligible fan link for pick %i", async (id, tmdbId, title) => {
  const { picks } = await issue();
  expect(picks.find((p) => p.id === id)).toMatchObject({
    why: "Recommended by fans of " + title,
    source: { tmdbId, title },
    wildcard: false,
  });
});

it("keeps the original evidence and pool order while changing the printed credit", async () => {
  const { evidence, picks, sequels } = await issue();
  expect(evidence?.pool.map((c) => [c.id, c.recommendedBy])).toEqual([
    [103, "Ash"],
    [104, "Cliffhanger"],
    [102, "Ash"],
    [105, null],
    [101, "Cliffhanger"],
    [106, "Cliffhanger"],
  ]);
  expect(evidence?.connections.get(101)).toBe("caught-up");
  expect(evidence?.connections.get(102)).toBe("finished");
  const other = picks.find((p) => p.id === 105);
  expect(other?.source).toBeUndefined();
  expect(other?.why).toBe("Your library favours Mystery");
  const wildcard = picks.find((p) => p.wildcard);
  expect(wildcard?.id).toBe(106);
  expect(wildcard?.source).toBeUndefined();
  expect(wildcard?.why).toMatch(/^A wildcard/);
  expect(sequels).toMatchObject([
    {
      parentId: 30,
      card: { id: 107, why: "Sequel to Cliffhanger", source: { tmdbId: 30, title: "Cliffhanger" } },
    },
  ]);
});

it("preserves a scored trait reason if the original source had no name", async () => {
  const { picks } = await issue("");
  const card = picks.find((c) => c.id === 101);
  expect(card?.why).toBe("Your library favours Mystery");
  expect(card?.source).toBeUndefined();
});

it("skips an unprintable preferred source", async () => {
  const { picks } = await issue("Cliffhanger", "   ");
  expect(picks.find((c) => c.id === 101)?.source).toEqual({ tmdbId: 60, title: "Amber" });
});
