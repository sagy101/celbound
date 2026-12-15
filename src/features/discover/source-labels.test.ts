import { expect, it } from "vitest";
import { sourceLabels } from "./source-labels";

function show(tmdbId: number, name: string, firstAirDate: string | null = null) {
  return { tmdbId, name, firstAirDate };
}

it("leaves distinct names and punctuation unchanged, even without dates", () => {
  expect(sourceLabels([])).toEqual(new Map());
  expect(sourceLabels([show(1, "Rain!", "2014-06-02"), show(2, "Rain")])).toEqual(
    new Map([
      [1, { tmdbId: 1, title: "Rain!" }],
      [2, { tmdbId: 2, title: "Rain" }],
    ]),
  );
});

it("distinguishes remakes across width, casing and whitespace without rewriting the title", () => {
  const originals = [
    show(3, "Ｒain  Song", "2000-02-29"),
    show(4, "rain\u00a0song", "2022-03-04"),
    show(5, "  RAIN SONG "),
  ];
  const labels = sourceLabels(originals);
  expect(labels.get(3)).toEqual({ tmdbId: 3, title: "Ｒain  Song (2000)" });
  expect(labels.get(4)).toEqual({ tmdbId: 4, title: "rain\u00a0song (2022)" });
  expect(labels.get(5)).toEqual({ tmdbId: 5, title: "  RAIN SONG ", ambiguous: true });
  expect(sourceLabels(originals.toReversed())).toEqual(labels);
});

it("withholds incomplete dates, invalid days, year zero and timestamps", () => {
  const dates = [null, "", "2024", "2012-02", "1999-02-29", "0000-01-01", "2013-01-01T00:00:00Z"];
  for (const date of dates) {
    const labels = sourceLabels([show(6, "Bell", date), show(7, "Bell", "2020-04-10")]);
    expect(labels.get(6)).toEqual({ tmdbId: 6, title: "Bell", ambiguous: true });
    expect(labels.get(7)).toEqual({ tmdbId: 7, title: "Bell (2020)" });
  }
});

it("leaves all same-year sources ambiguous while resolving a different year in the group", () => {
  const originals = [
    show(8, "Dawn", "2019-03-10"),
    show(9, "DAWN", "2019-12-15"),
    show(10, "Dawn", "2024-03-10"),
    show(16, "Dawn", "2019-07-10"),
  ];
  const labels = sourceLabels(originals);
  expect(labels.get(8)).toEqual({ tmdbId: 8, title: "Dawn", ambiguous: true });
  expect(labels.get(9)).toEqual({ tmdbId: 9, title: "DAWN", ambiguous: true });
  expect(labels.get(10)).toEqual({ tmdbId: 10, title: "Dawn (2024)" });
  expect(labels.get(16)).toEqual({ tmdbId: 16, title: "Dawn", ambiguous: true });
  expect(sourceLabels(originals.toReversed())).toEqual(labels);
});

it("reserves literal year titles before generating any suffix", () => {
  const originals = [
    show(11, "Dawn", "2019-03-10"),
    show(12, "Dawn", "2022-01-01"),
    show(13, "DAWN   （２０１９）"),
  ];
  const labels = sourceLabels(originals);
  expect(labels.get(11)).toEqual({ tmdbId: 11, title: "Dawn", ambiguous: true });
  expect(labels.get(12)).toEqual({ tmdbId: 12, title: "Dawn (2022)" });
  expect(labels.get(13)).toEqual({ tmdbId: 13, title: "DAWN   （２０１９）" });
  expect(sourceLabels(originals.toReversed())).toEqual(labels);
});

it("does not stack year suffixes on same-name editions with an existing year", () => {
  const labels = sourceLabels([show(14, "Dawn (2019)", "2019-03-10"), show(15, "Dawn (2019)")]);
  expect(labels.get(14)).toEqual({ tmdbId: 14, title: "Dawn (2019)", ambiguous: true });
  expect(labels.get(15)).toEqual({ tmdbId: 15, title: "Dawn (2019)", ambiguous: true });
});

it("does not turn blank names into year-only destinations", () => {
  const labels = sourceLabels([show(1, "", "2018-01-02"), show(2, "  ", "2020-05-04")]);
  expect(labels.get(1)).toEqual({ tmdbId: 1, title: "", ambiguous: true });
  expect(labels.get(2)).toEqual({ tmdbId: 2, title: "  ", ambiguous: true });
});
