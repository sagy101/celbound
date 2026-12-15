import { expect, it } from "vitest";
import { choosePicks, type Candidate } from "../domain/recommend/rank";

function select(weights: number[], modelLast = false, genres?: string[][]) {
  const candidates: Candidate[] = weights.map((_, i) => ({
    id: i + 1,
    genres: genres?.[i] ?? ["genre-" + String(i)],
    features: { ["Tag: " + String(i)]: 1 },
    quality: 80,
    popularity: 3000,
    recommendedBy: null,
  }));
  const profile = Object.fromEntries(weights.map((weight, i) => ["Tag: " + String(i), weight]));
  const priority = modelLast ? new Map(candidates.map((c) => [c.id, c.id])) : undefined;
  return choosePicks(candidates, profile, 6, priority);
}

it.each([true, false])(
  "a dislike never wins the reserve over an equally strong unfamiliar alternative (model %s)",
  (model) => {
    const after = select([-7, 0, 4, 4, 4, 4, 4], model);
    expect(after).toHaveLength(6);
    expect(after.find((p) => p.wildcard)?.id).toBe(2);
    expect(after.some((p) => p.id === 1)).toBe(false);
  },
);
it("chooses the least conflict when every strong alternative has negative evidence", () => {
  const picks = select([-7, -5, -1, -4, -3, -6, -2]);
  expect(picks.find((p) => p.wildcard)?.id).toBe(3);
});
it("still explores the least familiar fit among positive candidates", () => {
  expect(select([4, 2, 5, 6, 3, 6, 7]).find((p) => p.wildcard)?.id).toBe(2);
});

it("does not bury the only positive match beneath five conflicting picks", () => {
  const picks = select([7, -1, -2, -3, -4, -5, -6]);
  expect(picks[0]).toMatchObject({ id: 1, wildcard: false });
  expect(picks.find((p) => p.wildcard)?.id).toBe(2);
});

it("keeps six feasible picks when a neutral reserve would block two genre slots", () => {
  const genres = [["X"], ["X"], ["Y"], ["Y"], ["Z"], ["Z"], ["X", "Y"]];
  const picks = select([5, 5, 5, 5, 5, -7, 0], false, genres);
  expect(picks.map((p) => p.id).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(picks.filter((p) => p.wildcard)).toHaveLength(1);
});

it.each([false, true])(
  "tries another neutral reserve before a conflict when genres overlap (model %s)",
  (model) => {
    const genres = [["X", "Y"], ["X"], ["X"], ["Y"], ["Y"], ["Z"], ["Z"], ["Z"], ["Z"]];
    const picks = select([0, 0, 5, 5, 5, 5, -7, 5, -1], model, genres);
    expect(picks).toHaveLength(6);
    expect(picks.find((pick) => pick.wildcard)?.id).toBe(2);
  },
);

it.each([6, 7, 12])(
  "keeps the sole taste match out of the wildcard when its rating pulls ahead in a pool of %i",
  (count) => {
    const rows: Candidate[] = Array.from({ length: count }, (_, i) => ({
      id: i + 1,
      genres: ["genre-" + String(i)],
      features: { ["Tag: " + String(i)]: 1 },
      quality: 80,
      popularity: 1000,
      recommendedBy: null,
    }));
    const profile = { "Tag: 0": 8, "Tag: 1": -3 };
    const priority = new Map(rows.map((c) => [c.id, count - c.id]));
    for (const score of [88, 89, 95]) {
      const rated = rows.map((c) => (c.id === 1 ? { ...c, quality: score } : c));
      for (const source of [rated, rated.toReversed()]) {
        for (const order of [undefined, priority]) {
          const picks = choosePicks(source, profile, 6, order);
          expect(picks).toHaveLength(6);
          expect(picks[0]).toMatchObject({ id: 1, wildcard: false });
          expect(picks.filter((p) => p.wildcard).map((p) => p.id)).toEqual([3]);
        }
      }
    }
  },
);

it.each(["model last", "shared genre", "shared genre with model"])(
  "keeps the top-rated sole match in the six with %s",
  (scenario) => {
    const shared = scenario !== "model last";
    const rows: Candidate[] = Array.from({ length: 7 }, (_, i) => ({
      id: i + 1,
      quality: i === 0 ? 95 : 80,
      genres: [shared && i < 3 ? "shared" : "genre-" + String(i)],
      popularity: 1000,
      features: { ["Tag: " + String(i)]: 1 },
      recommendedBy: shared && i === 2 ? "Other series" : null,
    }));
    const order = shared ? [3, 1, 2, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1];
    const priority =
      scenario === "shared genre"
        ? undefined
        : new Map(order.map((id, i) => [id, (3 * (7 - i)) / 7]));
    for (const quality of [95, 88, 80]) {
      const rated = rows.map((c) => (c.id === 1 ? { ...c, quality } : c));
      const picks = choosePicks(rated, { "Tag: 0": 1 }, 6, priority);
      expect(picks.find((p) => p.id === 1)).toMatchObject({ wildcard: false });
      expect(picks.map((p) => p.id).sort()).toEqual([1, 3, 4, 5, 6, 7]);
    }
  },
);

it("keeps all nine reachable when forcing the only match onto page one would strand a later title", () => {
  // Moving the match out of the second page leaves three titles sharing genre B.
  const fixtures: [number, string[], number][] = [
    [85, ["D"], 1582],
    [83, ["F"], 3889],
    [74, ["I", "C", "H"], 2626],
    [82, ["H", "G"], 3624],
    [79, ["B", "G"], 4381],
    [83, ["D", "B"], 4659],
    [80, ["D", "G", "A"], 3412],
    [75, ["I"], 807],
    [76, ["B", "H", "D"], 952],
  ];
  const rows = fixtures.map(([quality, genres, popularity], i) => ({
    id: i + 1,
    quality,
    genres,
    popularity,
    recommendedBy: i === 1 || i === 6 ? "Related" : null,
    features: { ["Tag: " + String(i)]: 1 },
  }));
  for (const size of [30, "archive"] as const) {
    const picks = choosePicks(rows, { "Tag: 0": 3 }, size);
    expect(picks.map((p) => p.id).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  }
});
