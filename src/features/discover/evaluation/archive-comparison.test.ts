import { expect, it } from "vitest";
import { archiveSelection } from "../archive-selection";
import { archiveComparison } from "./archive-comparison";
import { digest } from "./snapshot";
import { archiveExample } from "./archive-example";

it("compares the first six on the same eligible titles and distinguishes retrieval losses", () => {
  const input = archiveExample();
  const report = archiveComparison(input);
  expect(report).toMatchObject({
    quarter: "2026-10-01",
    mapping: { ambiguous: 1 },
    requested: 14,
    missing: 1,
    duplicates: 1,
    unexpected: 1,
    withheld: { date: 1, prequel: 1, later: 1, withdrawn: 1 },
    available: { titles: 13 },
    eligible: { titles: 9, continuing: 1 },
    personalized: { titles: 6, conflicts: 0, positive: 5 },
    popularity: { titles: 6, conflicts: 3, positive: 2 },
    overlap: 3,
  });
  const candidates = input.rows.slice(0, 9);
  const expected = archiveSelection(candidates, input.mapping, input.sources, input.weights);
  expect(report.reachable).toBe(expected.length);
  expect(report.personalized.orderHash).toBe(digest(expected.slice(0, 6).map((a) => a.id)));
  expect(report.personalized.byYear[1977]).toBe(1);
  expect(report.eligible.byYear[2026]).toBe(1);
  expect(report.popularity.byYear[1977]).toBeUndefined();
  expect(JSON.stringify(report)).not.toMatch(/Fiction|Quiet|Tag:|tmdbId|title":/);
  expect(archiveComparison({ ...input, rows: input.rows.toReversed() })).toEqual(report);
});

it("keeps no response distinct from zero matches and reports incomplete lists without padding", () => {
  const input = archiveExample();
  const empty = archiveComparison({ ...input, rows: [] });
  expect(empty).toMatchObject({
    missing: 14,
    eligible: { titles: 0 },
    personalized: { titles: 0, meanFit: null },
    overlap: 0,
  });
  const short = archiveComparison({ ...input, rows: input.rows.slice(0, 3) });
  expect(short).toMatchObject({
    eligible: { titles: 3 },
    personalized: { titles: 3 },
    popularity: { titles: 3 },
    overlap: 3,
  });
  const concentrated = archiveComparison({
    ...input,
    rows: input.rows.map((row) => ({ ...row, genres: ["Drama"] })),
  });
  expect(concentrated).toMatchObject({
    eligible: { titles: 9 },
    reachable: 2,
    personalized: { titles: 2 },
    popularity: { titles: 6 },
  });
});

it("keeps the pool fixed on preference reversal and counts only unique first releases", () => {
  const data = archiveExample();
  const initial = archiveComparison(data);
  const reversed = archiveComparison({ ...data, weights: { "Tag: Quiet": -8, "Tag: Noise": 8 } });
  expect(reversed.poolHash).toBe(initial.poolHash);
  expect(reversed.popularity.orderHash).toBe(initial.popularity.orderHash);
  expect(reversed.personalized.orderHash).not.toBe(initial.personalized.orderHash);
  expect(reversed.personalized.positive).toBe(3);
  const later = archiveComparison({ ...data, now: new Date("2027-01-01T00:00:00Z") });
  expect(later.eligible.titles).toBe(initial.eligible.titles + 1);
  expect(later.poolHash).not.toBe(initial.poolHash);
});

it("counts every release by premiere year and binds the pool to airing status", () => {
  const data = archiveExample();
  const rows = data.rows.map((r) => ({
    ...r,
    date: { ...r.date, year: r.id <= 5 ? 1988 : r.id <= 9 ? 1997 : r.date.year },
  }));
  const report = archiveComparison({ ...data, rows });
  expect(report.eligible.byYear).toEqual({ 1988: 5, 1997: 4 });
  expect(report.available.undated).toBe(1);
  expect(report.eligible.unobservedWithinRange).toBe(8);
  expect(report.personalized.byYear).toEqual({ 1988: 5, 1997: 1 });
  expect(report.popularity.byYear).toEqual({ 1988: 2, 1997: 4 });
  const finished = rows.map((r) => ({ ...r, status: "FINISHED" }));
  expect(archiveComparison({ ...data, rows: finished }).poolHash).not.toBe(report.poolHash);
});

it("keeps exact cancellations neutral and equivalent duplicate feature maps in the same pool", () => {
  const data = archiveExample();
  const weights = { "Tag: Quiet": 8, "Tag: Soft": 8, "Tag: Noise": -8, "Tag: Loud": -8 };
  const features = { "Tag: Quiet": 1, "Tag: Soft": 0.5, "Tag: Noise": 1, "Tag: Loud": 0.5 };
  const rows = data.rows.map((r, index) =>
    r.id === 3
      ? {
          ...r,
          quality: 81,
          features:
            index === 2
              ? features
              : { "Tag: Quiet": 1, "Tag: Noise": 1, "Tag: Soft": 0.5, "Tag: Loud": 0.5 },
        }
      : r,
  );
  const a = archiveComparison({ ...data, weights, rows });
  expect(a.personalized.conflicts).toBe(0);
  expect(archiveComparison({ ...data, weights, rows: rows.toReversed() })).toEqual(a);
});
