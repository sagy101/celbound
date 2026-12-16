import { expect, it } from "vitest";
import { episodeRevision } from "./episode-revision";

const gap = { addedAt: "2020", season: 1, episode: 0, changedAt: null };

it("preserves an untouched episode zero and the exact correction after Undo", () => {
  const corrected = {
    ...gap,
    changedAt: "2020-01-02",
    undoRevision: "12345678-1234-4000-8000-123456789012",
  };
  expect(episodeRevision.parse(gap)).toStrictEqual(gap);
  expect(episodeRevision.parse(corrected)).toStrictEqual(corrected);
});

it.each([
  { ...gap, addedAt: "" },
  { ...gap, season: 0 },
  { ...gap, episode: -1 },
  { ...gap, episode: 0.5 },
  { ...gap, changedAt: "" },
  { addedAt: gap.addedAt, season: 1, episode: 0 },
  { ...gap, undoRevision: "12345678-1234-1000-8000-123456789012" },
  { ...gap, extra: true },
])("rejects an invalid episode revision %j", (input) => {
  expect(episodeRevision.safeParse(input).success).toBe(false);
});
