import { describe, expect, it } from "vitest";
import { deriveShowStatus } from "../domain/status";
import { inWatchRange } from "../domain/watch-range";
import { mayImportWatch } from "../domain/conflict";

const episode = { seasonNumber: 1, episodeNumber: 1, airDate: "2024-10-11", watched: false };
const today = "2024-10-11";
describe("derived status", () => {
  it.each([
    [null, false, [], "plan"],
    [null, true, [{ ...episode, watched: true, seasonNumber: 0 }], "plan"],
    [null, false, [{ ...episode, watched: true, airDate: null }], "plan"],
    [null, true, [{ ...episode, watched: true, airDate: "2024-10-12" }], "plan"],
    [null, true, [{ ...episode, watched: true, airDate: "2024-10-10" }, episode], "watching"],
    [
      null,
      true,
      [
        { ...episode, watched: true },
        { ...episode, airDate: "2024-10-12" },
      ],
      "completed",
    ],
    [null, false, [episode, { ...episode, watched: true }], "watching"],
    [null, false, [{ ...episode, watched: true }], "caught-up"],
    [null, true, [{ ...episode, watched: true }], "completed"],
    ["paused", true, [], "paused"],
    ["dropped", false, [], "dropped"],
  ] satisfies [
    "paused" | "dropped" | null,
    boolean,
    (Omit<typeof episode, "airDate"> & { airDate: string | null })[],
    string,
  ][])("derives %s %s %j as %s", (manualStatus, ended, episodes, expected) => {
    expect(deriveShowStatus({ manualStatus, ended, episodes }, today)).toBe(expected);
  });
});
it("excludes specials, undated and future episodes from everything aired", () => {
  expect(inWatchRange(episode, { kind: "nothing" }, today)).toBe(false);
  for (const [row, expected] of [
    [episode, true],
    [{ ...episode, seasonNumber: 0 }, false],
    [{ ...episode, airDate: null }, false],
    [{ ...episode, airDate: "2024-10-12" }, false],
  ] satisfies [Omit<typeof episode, "airDate"> & { airDate: string | null }, boolean][])
    expect(inWatchRange(row, { kind: "aired" }, today)).toBe(expected);
});
it("selects a coordinate prefix without specials, including its endpoint", () => {
  const range = { kind: "episode", seasonNumber: 2, episodeNumber: 5 } satisfies Parameters<
    typeof inWatchRange
  >[1];
  for (const [seasonNumber, episodeNumber, expected] of [
    [0, 1, false],
    [1, 40, true],
    [2, 1, true],
    [2, 5, true],
    [2, 6, false],
    [3, 1, false],
  ] satisfies [number, number, boolean][]) {
    expect(inWatchRange({ ...episode, seasonNumber, episodeNumber }, range, today)).toBe(expected);
  }
});
it("reserves explicit manual watch decisions when importing history", () => {
  expect(mayImportWatch(null)).toBe(true);
  expect(mayImportWatch(0)).toBe(false);
  expect(mayImportWatch(Date.parse("2024-10-11T23:00:00Z"))).toBe(false);
});
