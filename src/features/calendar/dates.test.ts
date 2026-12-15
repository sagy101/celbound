import { expect, it } from "vitest";
import { episode, series } from "../show/components/catalog-fixture";
import { airingsByDay, nextAiring, period, shift } from "./dates";

it("uses Monday weeks at date resolution and clamps month navigation", () => {
  expect(period("2027-01-03", "week")).toEqual({ start: "2026-12-28", end: "2027-01-03" });
  expect(period("2024-02-10", "month")).toEqual({ start: "2024-02-01", end: "2024-02-29" });
  expect(shift("2024-03-31", "month", -1)).toBe("2024-02-29");
  expect(shift("2026-12-31", "week", 1)).toBe("2027-01-07");
});

it("includes only dated airings in the period from non-dropped shows, ordered by day and episode", () => {
  const shows = [
    series("One", {
      episodes: [
        episode(2, { airDate: "2026-04-07" }),
        episode(3, { airDate: "2026-04-06" }),
        episode(1, { airDate: "2026-04-06" }),
        episode(4, { airDate: null }),
        episode(5, { airDate: "2026-04-14" }),
      ],
    }),
    series("Dropped", { status: "dropped" }),
    series("Paused", { status: "paused", episodes: [episode(8, { airDate: "2026-04-12" })] }),
  ];
  const days = airingsByDay(shows, period("2026-04-08", "week"));
  expect(
    [...days].map(([date, items]) => [date, items.map((item) => item.episode.episodeNumber)]),
  ).toEqual([
    ["2026-04-06", [1, 3]],
    ["2026-04-07", [2]],
    ["2026-04-12", [8]],
  ]);
});

it("opens on the earliest regular cover release, even from Sunday across New Year", () => {
  const shows = [
    series("Closed", { status: "dropped", episodes: [episode(1, { airDate: "2029-01-01" })] }),
    series("Later", { episodes: [episode(2, { airDate: "2029-01-07" })] }),
    series("Earlier", {
      episodes: [
        episode(3, { airDate: "2028-12-31" }),
        episode(4, { airDate: "2029-01-01", seasonNumber: 0 }),
        episode(5, { airDate: "2029-01-02" }),
      ],
    }),
  ];
  expect(nextAiring(shows, "2028-12-31")).toBe("2029-01-02");
  expect(nextAiring(shows.slice(0, 2), "2028-12-31")).toBe("2029-01-07");
  expect(nextAiring(shows.slice(0, 2), "2028-12-30")).toBeUndefined();
});
