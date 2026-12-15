import { expect, it, vi } from "vitest";
import { getDatabase } from "../../../db/client";
import { kv } from "../../../db/schema";
import { changeEpisode, markRange, setManualStatus, setSeasonWatched } from "../../show/tracking";
import { undoWatchChange } from "../../show/watch-undo";
import { archiveView, clock, expose, id, library, read, start, day } from "./measurement-fixture";

it.each([
  ["seasonal", 14, 0],
  ["seasonal", 14, 1],
  ["seasonal", 30, 0],
  ["seasonal", 30, 1],
  ["archive", 14, 0],
  ["archive", 14, 1],
  ["archive", 30, 0],
  ["archive", 30, 1],
] as const)("keeps a bulk mark at %s day %i + %i ms on its gesture clock", (section, days, ms) => {
  vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
  if (section === "archive") archiveView();
  else expose();
  clock(1);
  library(3);
  if (days === 30) changeEpisode(1, true);
  clock(days, ms);
  // Force a two-millisecond advance without changing the viewing history.
  setManualStatus(id, null);
  setManualStatus(id, null);
  const receipt = setSeasonWatched(id, 1, true);
  if (!receipt) throw Error("Expected season receipt");
  const result = (cutoff: number) => {
    const report = read(cutoff);
    const total = section === "archive" ? report.archive.total : report.total;
    return days === 14 ? total.starts14 : total.continuation30;
  };
  const expected =
    ms === 0 ? { hits: 0, eligible: 0, excluded: 1 } : { hits: 0, eligible: 1, excluded: 0 };
  expect(result(31)).toMatchObject(expected);
  if (ms === 0) expect(result(days)).toMatchObject(expected);
  expect(undoWatchChange(receipt).restored).toBe(days === 14 ? 3 : 2);
  expect(result(31)).toMatchObject({ hits: 0, eligible: 1, excluded: 0 });
});

it("restores the exact initialization deadline through Unwatch and Undo", () => {
  expose();
  clock(14);
  library(2);
  setManualStatus(id, null);
  markRange(id, { kind: "aired" });
  expect(read(14).total.starts14).toMatchObject({ eligible: 0, excluded: 1 });
  const receipt = setSeasonWatched(id, 1, false);
  if (!receipt) throw Error("Expected season receipt");
  expect(read(14).total.starts14).toMatchObject({ eligible: 1, excluded: 0 });
  expect(undoWatchChange(receipt).restored).toBe(2);
  expect(read(14).total.starts14).toMatchObject({ eligible: 0, excluded: 1 });
  const keys = getDatabase()
    .$client.prepare("SELECT value FROM kv WHERE key GLOB 'watch.advance/*'")
    .all();
  expect(keys).toEqual([{ value: "1" }]);
});

it("keeps ordinary season marks and simultaneous individual taps out of the bulk adjustment log", () => {
  expose();
  clock(1);
  library(2);
  setSeasonWatched(id, 1, true);
  changeEpisode(2, false);
  changeEpisode(2, true);
  expect(
    getDatabase().$client.prepare("SELECT key FROM kv WHERE key GLOB 'watch.advance/*'").all(),
  ).toEqual([]);
  expect(read().total.starts14).toMatchObject({ eligible: 0, excluded: 1 });
});

it.each(["0", "-1", "01", "1.5", "9007199254740992", "9999999999999", "single"])(
  "rejects invalid or conflicting bulk adjustments (%s)",
  (value) => {
    expose();
    clock(1);
    library();
    if (value === "single") changeEpisode(1, true);
    else setSeasonWatched(id, 1, true);
    getDatabase()
      .insert(kv)
      .values({
        key: "watch.advance/" + new Date(start + day).toISOString(),
        value: value === "single" ? "1" : value,
      })
      .run();
    expect(() => read()).toThrow();
  },
);
