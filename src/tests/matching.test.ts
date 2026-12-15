import { expect, it } from "vitest";
import { matchSeries, rankSeries } from "../domain/matching/series";
import { inferSeason, resolveEpisode } from "../domain/matching/season-link";
import { classifyPlay, reconcile } from "../domain/matching/reconcile";

const show = { title: "Blue Planet", year: 2024, animation: true };
const candidate = { ...show, id: 10 };
it("accepts normalized titles and original names but leaves ties in the inbox", () => {
  expect(matchSeries({ ...show, title: "BLUE—PLANET" }, [candidate])).toBe(10);
  expect(
    matchSeries({ ...show, title: "青い惑星" }, [{ ...candidate, originalTitle: "青い惑星" }]),
  ).toBe(10);
  expect(matchSeries(show, [candidate, { ...candidate, id: 20 }])).toBeNull();
  expect(matchSeries(show, [])).toBeNull();
  expect(matchSeries(show, [{ ...candidate, title: "Planet" }])).toBeNull();
  expect(matchSeries(show, [{ ...candidate, year: 2014 }])).toBeNull();
  expect(matchSeries(show, [{ ...candidate, animation: false }])).toBeNull();
  expect(matchSeries({ ...show, year: null }, [candidate])).toBeNull();
  expect(matchSeries({ ...show, title: "!" }, [{ ...candidate, title: "!" }])).toBeNull();
});

const season = [
  { id: 1, season: 1, number: 1, date: "2025-01-01" },
  { id: 2, season: 1, number: 2, date: "2025-01-08" },
  { id: 3, season: 1, number: 3, date: "2025-04-07" },
  { id: 4, season: 1, number: 4, date: "2025-04-14" },
];
const cour = [
  { number: 1, date: "2025-04-10" },
  { number: 2, date: "2025-04-11" },
];
it("links a split season using two independent air dates within three days", () => {
  const link = inferSeason(cour, season);
  expect(link).toEqual({ season: 1, offset: 2 });
  expect(resolveEpisode(1, link, season)).toBe(3);
  expect(resolveEpisode(2, link, season)).toBe(4);
  expect(resolveEpisode(null, link, season)).toBeNull();
  expect(resolveEpisode(3, link, season)).toBeNull();
  expect(resolveEpisode(0, link, season)).toBeNull();
  expect(resolveEpisode(1, null, season)).toBeNull();
});
it("maps absolute numbers back to a new season", () => {
  const second = season.slice(2).map((e) => ({ ...e, season: 2, number: e.number - 2 }));
  expect(inferSeason(season.slice(2), second)).toEqual({ season: 2, offset: -2 });
});
it("never uses dubs, recaps, missing dates or ambiguous matches as confirmation", () => {
  const first = { number: 1, date: "2025-04-07" };
  expect(
    inferSeason(
      [first, first, { number: null, date: first.date }, { number: 2, date: null }],
      season,
    ),
  ).toBeNull();
  expect(inferSeason([first, { number: 2, date: "2025-04-18" }], season)).toBeNull();
  const copy = season.map((e) => ({ ...e, season: 2 }));
  expect(inferSeason(cour, [...season, ...copy])).toBeNull();
  expect(
    inferSeason(
      cour,
      season.map((e) => ({ ...e, season: 0 })),
    ),
  ).toBeNull();
  expect(
    inferSeason(
      cour,
      season.map((e) => ({ ...e, date: null })),
    ),
  ).toBeNull();
});
const play = { completed: null, position: 90, duration: 100, playedAt: 100 };
it("classifies history imports and preserves manual changes regardless of the play date", () => {
  expect(classifyPlay({ ...play, completed: false, position: 90.106 }, 1, null)).toBe(
    "belowThreshold",
  );
  expect(classifyPlay(play, null, null)).toBe("inbox");
  expect(classifyPlay(play, 1, null)).toBe("applied");
  expect(classifyPlay(play, 1, 100)).toBe("ignored");
  expect(classifyPlay(play, 1, 101)).toBe("ignored");
  expect(classifyPlay(play, 1, 99)).toBe("ignored");
  expect(classifyPlay({ ...play, position: 89 }, 1, null)).toBe("belowThreshold");
  expect(classifyPlay({ ...play, duration: 0 }, null, null)).toBe("belowThreshold");
  expect(classifyPlay({ ...play, completed: true, position: 0 }, 1, null)).toBe("applied");
});
it("rejects batches with missing or double-counted decisions", () => {
  expect(reconcile(4, ["applied", "inbox", "ignored", "belowThreshold"])).toEqual({
    applied: 1,
    inbox: 1,
    ignored: 1,
    belowThreshold: 1,
  });
  expect(() => reconcile(1, [])).toThrow(/expected 1/i);
  expect(() => reconcile(1, ["applied", "ignored"])).toThrow(/expected 1/i);
});

it("offers plausible names for human review but never auto-selects a partial title", () => {
  const remake = { ...candidate, id: 11, year: 1990 };
  const other = { ...candidate, id: 12, title: "Red Moon" };
  const near = { ...candidate, id: 13, title: "Blue Planet II" };
  expect(rankSeries(show, [other, near, remake, candidate]).map((c) => c.id)).toEqual([10, 11, 13]);
  expect(matchSeries(show, [near])).toBeNull();
});
