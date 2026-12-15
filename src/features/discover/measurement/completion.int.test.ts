import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { getDatabase } from "../../../db/client";
import { episodes } from "../../../db/schema";
import { changeEpisode } from "../../show/tracking";
import { undoWatchChange } from "../../show/watch-undo";
import { archiveView, clock, expose, library, read } from "./measurement-fixture";

it.each(["seasonal", "archive"])(
  "does not substitute another watch for a corrected %s completion after a catalog refresh",
  (section) => {
    const archive = section === "archive";
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
    if (archive) archiveView();
    else expose();
    const finishes = () => {
      const report = read();
      return (archive ? report.archive : report).total.feedback.completions30;
    };
    const active = (value: boolean) =>
      getDatabase().update(episodes).set({ active: value }).where(eq(episodes.tmdbId, 1)).run();
    clock(1);
    library(3);
    changeEpisode(1, true);
    active(false);
    changeEpisode(3, true);
    expect(changeEpisode(2, true).milestone).toBe("completed");
    expect(finishes()).toBe(1);
    const correction = changeEpisode(3, false).undoToken;
    if (!correction) throw Error("Missing correction");
    expect(finishes()).toBe(0);
    active(true);
    expect.soft(finishes()).toBe(0);
    expect(undoWatchChange(correction).restored).toBe(1);
    expect(finishes()).toBe(1);
  },
);

it.each([null, "2026-04-01"])("keeps a finish when correcting an unaired watch (%s)", (airDate) => {
  expose();
  clock(1);
  library(2);
  getDatabase().update(episodes).set({ airDate }).where(eq(episodes.tmdbId, 1)).run();
  changeEpisode(1, true);
  expect(changeEpisode(2, true).milestone).toBe("completed");
  changeEpisode(1, false);
  expect(read().total.feedback.completions30).toBe(1);
});

it("separates unverified legacy finishes from confirmed completions", () => {
  expose();
  clock(1);
  library();
  changeEpisode(1, true);
  getDatabase().$client.exec(`
    UPDATE kv SET value=json_remove(value, '$.completed[0].digest')
    WHERE key GLOB 'discover/follow/*'
  `);
  expect(read(29).total.feedback).toMatchObject({ unverifiedCompletions30: 0 });
  expect(read().total.feedback).toMatchObject({ completions30: 0, unverifiedCompletions30: 1 });
});
