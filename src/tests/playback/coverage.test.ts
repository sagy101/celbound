import { expect, it } from "vitest";
import type { PlaybackSample } from "../../lib/cinema";
import { coverage } from "../../domain/playback/coverage";

const sample: PlaybackSample = { event: "checkpoint", position: 93, duration: 100 };

it("merges unique time, leaving repeats and gaps out of the 85% threshold", () => {
  const prior: [number, number][] = [
    [0, 35],
    [65, 70],
  ];
  const partial = coverage("ranges", prior, {
    ...sample,
    intervals: [
      [70, 99.99],
      [50, 69],
      [1, 35],
    ],
  });
  expect(partial).toEqual({
    intervals: [
      [0, 35],
      [50, 99.99],
    ],
    completion: null,
  });
  const finished = coverage("ranges", partial.intervals, {
    ...sample,
    intervals: [
      [99, 100],
      [50, 60],
    ],
  });
  expect(finished).toEqual({
    intervals: [
      [0, 35],
      [50, 100],
    ],
    completion: "measured",
  });
  expect(prior).toEqual([
    [0, 35],
    [65, 70],
  ]);
});

it.each(["pause", "stop", "end"] as const)(
  "uses position only for a confirmed %s in position mode",
  (event) => {
    const check = { ...sample, event };
    expect(coverage("position", [], { ...check, position: 84.99 }).completion).toBeNull();
    expect(coverage("position", [], { ...check, position: 85 }).completion).toBe("estimated");
    expect(coverage("position", [], check).completion).toBe("estimated");
    expect(coverage("ranges", [], check).completion).toBeNull();
    expect(coverage("ranges", [], { ...check, intervals: [] }).completion).toBeNull();
    expect(coverage("ranges", [], { ...check, intervals: [[1, 99]] }).completion).toBe("measured");
  },
);

it.each(["start", "resume", "stall", "tracks", "seek"] as const)(
  "never awards time on %s",
  (event) => {
    const check: PlaybackSample = { ...sample, event, intervals: [[0, 100]] };
    for (const mode of ["position", "ranges"] as const)
      expect(coverage(mode, [], check)).toEqual({ intervals: [], completion: null });
  },
);

it("bounds fragmented storage without crediting gaps or dropping the longest interval", () => {
  const prior = Array.from({ length: 256 }, (_, i): [number, number] => [i, i + 0.1]);
  const result = coverage("ranges", prior, { ...sample, duration: 512, intervals: [[256, 512]] });
  expect(result.intervals).toHaveLength(256);
  expect(result.intervals).toContainEqual([256, 512]);
  expect(result.completion).toBeNull();
});
