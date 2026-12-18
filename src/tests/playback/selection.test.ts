import { expect, it } from "vitest";
import type { VideoCandidate } from "../../lib/cinema";
import { rankCandidates, rankPreparation } from "../../domain/playback/selection";

const now = 1_800_000_000_000;
function row(
  fileIndex: number,
  seeders: number | null,
  ready = false,
  observedAt: number | null = now,
) {
  const candidate: VideoCandidate = {
    fileIndex,
    hash: "a".repeat(40),
    filename: "Sky.Courier.2024.S01E02.mp4",
    bytes: 500_000_000,
    seeders,
    observedAt,
  };
  return { candidate, ready };
}

const pool = [
  row(0, 0, true),
  row(1, null, true),
  row(2, 1),
  row(3, 4),
  row(4, 5),
  row(5, 9),
  row(6, 10),
  row(7, 0),
  row(8, null),
  row(9, 100, false, now - 3_600_000),
  row(10, 10, false, null),
  row(11, 10, false, now + 1),
  row(12, 2),
  row(12, 20),
  row(13, 1, true),
  row(14, 10),
  row(14, 10),
  row(15, 1.5),
];
it.each([
  { minimum: 1, eligible: [13, 0, 1, 6, 14, 5, 4, 3, 2] },
  { minimum: 5, eligible: [13, 0, 1, 6, 14, 5, 4] },
  { minimum: 10, eligible: [13, 0, 1, 6, 14] },
] as const)(
  "compares the same pool at $minimum seeds, independent of index order",
  ({ minimum, eligible }) => {
    for (const rows of [pool, pool.toReversed()]) {
      expect(rankCandidates(rows, now, minimum).map((file) => file.fileIndex)).toEqual(eligible);
    }
  },
);
it("prefers practical sizes for equal health and never auto-selects a large dead pack", () => {
  const small = row(3, 5);
  const large = row(1, 5);
  const pack = row(2, 0);
  large.candidate.bytes = 2_000_000_000;
  pack.candidate.bytes = 100_000_000_000;
  expect(rankCandidates([large, pack, small], now)).toEqual([small.candidate, large.candidate]);
});
it("does not resolve a file conflict by trusting readiness", () => {
  const impostor = row(1, 1, true);
  impostor.candidate.filename = "Sky.Courier.2024.S01E01.mp4";
  expect(rankCandidates([row(1, 1), impostor], now)).toEqual([]);
});
it("uses resolution then hash for otherwise tied files, with unknown sizes last", () => {
  const low = row(1, 5);
  low.candidate.filename = "Sky.Courier.2024.S01E02.480p.mp4";
  const high = row(2, 5);
  high.candidate.filename = "Sky.Courier.2024.S01E02.1080p.mp4";
  const missing = row(3, 5);
  missing.candidate.bytes = null;
  const other = row(1, 5);
  other.candidate.hash = "b".repeat(40);
  other.candidate.filename = low.candidate.filename;
  for (const rows of [
    [missing, low, high, other],
    [other, high, low, missing],
  ]) {
    expect(rankCandidates(rows, now)).toEqual([
      high.candidate,
      low.candidate,
      other.candidate,
      missing.candidate,
    ]);
  }
});
it("keeps the 15 minute freshness boundary and rejects conflicting timestamps", () => {
  const edge = row(1, 5, false, now - 900_000);
  expect(
    rankCandidates(
      [edge, row(2, 5, false, now - 900_001), row(3, 5), row(3, 5, false, now - 1)],
      now,
    ),
  ).toEqual([edge.candidate]);
});

it("keeps ready MP4 and WebM ahead of MKV while preserving each group's ranking", () => {
  const mp4 = row(1, null, true);
  const webm = row(2, null, true);
  webm.candidate.filename = "Sky.Courier.2024.S01E02.webm";
  webm.candidate.bytes = null;
  const small = row(3, 5, true);
  small.candidate.filename = "Sky.Courier.2024.S01E02.MKV";
  small.candidate.bytes = 10_000_000;
  const popular = row(4, 10, true);
  popular.candidate.filename = "Sky.Courier.2024.S01E02.mkv";
  for (const rows of [
    [small, webm, popular, mp4],
    [mp4, popular, webm, small],
  ]) {
    expect(rankCandidates(rows, now)).toEqual([
      mp4.candidate,
      webm.candidate,
      popular.candidate,
      small.candidate,
    ]);
  }
});

it("keeps ready MKV ahead of unready files and leaves preparation ranking unchanged", () => {
  const mp4 = row(1, 10);
  const mkv = row(2, 20);
  mkv.candidate.filename = "Sky.Courier.2024.S01E02.mkv";
  const ready = row(3, null, true);
  ready.candidate.filename = mkv.candidate.filename;
  expect(rankCandidates([mp4, mkv, ready], now)).toEqual([
    ready.candidate,
    mkv.candidate,
    mp4.candidate,
  ]);
});

function reported(hash: string, reportedSeeders: number): VideoCandidate {
  return { ...row(2, null, false, null).candidate, hash: hash.repeat(40), reportedSeeders };
}

it("uses undated reports only for explicit preparation, with five as the minimum", () => {
  const first = reported("a", 5);
  const second = { ...reported("b", 5), bytes: null };
  const popular = { ...reported("c", 12), filename: "Sky.Courier.2024.S01E02.mkv" };
  const weak = reported("d", 4);
  const invalid = [NaN, Infinity, 5.5, Number.MAX_SAFE_INTEGER + 1];
  const hints = [first, second, popular, weak];
  for (const files of [hints, hints.toReversed()]) {
    expect(rankPreparation(files, now)).toEqual([popular, first, second]);
    expect(
      rankCandidates(
        files.map((candidate) => ({ candidate, ready: false })),
        now,
      ),
    ).toEqual([]);
    expect(
      rankCandidates(
        files.map((candidate) => ({ candidate, ready: true })),
        now,
      ),
    ).toEqual([first, weak, second, popular]);
  }
  for (const value of invalid) expect(rankPreparation([reported("a", value)], now)).toEqual([]);
});

it("uses the dated measurement whenever present and never substitutes a report for stale health", () => {
  const edge = { ...reported("c", 1), seeders: 5, observedAt: now - 900_000 };
  const fresh = { ...row(0, 10).candidate, hash: "d".repeat(40) };
  const report = reported("b", 6);
  expect(rankPreparation([edge, report, fresh], now)).toEqual([fresh, report, edge]);
  for (const [seeders, observedAt] of [
    [4, now],
    [10, now - 900_001],
    [10, now + 1],
    [10, null],
    [null, now],
    [10.5, now],
  ] as const) {
    expect(rankPreparation([{ ...reported("a", 30), seeders, observedAt }], now)).toEqual([]);
  }
});

it("suppresses preparation on duplicate conflicts and sibling indices in either order", () => {
  const first = reported("a", 9);
  const dated = { ...first, seeders: 5, observedAt: now };
  const other = reported("b", 6);
  for (const pair of [
    [first, { ...first, reportedSeeders: 10 }],
    [first, row(2, null, false, null).candidate],
    [first, { ...first, fileIndex: 0 }],
    [dated, { ...dated, fileIndex: 3 }],
    [dated, { ...dated, reportedSeeders: 10 }],
    [dated, { ...dated, observedAt: now - 1 }],
    [dated, { ...dated, seeders: 10 }],
    [first, { ...first, bytes: 42 }],
    [first, { ...first, filename: "Sky.Courier.2024.S01E03.mp4" }],
  ]) {
    expect(rankPreparation([other, ...pair], now)).toEqual([other]);
    expect(rankPreparation([...pair.toReversed(), other], now)).toEqual([other]);
  }
  expect(rankPreparation([first, { ...first }, other], now)).toEqual([first, other]);
});
