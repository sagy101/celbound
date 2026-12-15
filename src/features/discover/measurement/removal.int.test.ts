import { expect, it, vi } from "vitest";
import { getDatabase } from "../../../db/client";
import { removeShow } from "../../show/server";
import { changeEpisode } from "../../show/tracking";
import { recordView, registerIssue } from "./exposure";
import { clock, day, expose, id, library, pick, read } from "./measurement-fixture";
import { recordReaction } from "./record-reaction";

function add() {
  library(4);
  recordReaction(id, { kind: "added", at: Date.now() });
}

// A second device can report a view of an open Discover card after Search Add.
function delayedView(section: "local" | "archive") {
  vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
  const db = getDatabase();
  const issue = registerIssue(db, [pick], section);
  if (!issue) throw Error("Missing issue");
  clock(0, 1);
  add();
  clock(0, 2);
  recordView(db, { issue, id: pick.id, position: 1, lead: false, kind: "dwell" });
}

it.each([
  ["local", 0],
  ["archive", 0],
  ["local", day],
  ["archive", day],
] as const)(
  "excludes the %s re-add %i ms after removal even without a vote or drop",
  (section, delay) => {
    delayedView(section);
    clock(1);
    removeShow(id);
    clock(1, delay);
    add();
    clock(3);
    changeEpisode(1, true);
    clock(4);
    changeEpisode(2, true);
    const report = read();
    expect(section === "archive" ? report.archive.total : report.total).toMatchObject({
      starts14: { hits: 0, excluded: 1 },
      continuation30: { hits: 0, eligible: 0 },
      feedback: { adds14: 1, earlyDrops14: 0, dismissals14: 0 },
    });
  },
);

it("keeps the first start when Remove finds no membership", () => {
  expose();
  clock(1);
  removeShow(id);
  clock(2);
  add();
  clock(3);
  changeEpisode(1, true);
  expect(read().total.starts14).toMatchObject({ hits: 1, excluded: 0 });
});

it.each([
  ["local", "on", 0, 1],
  ["local", "on", 1, 0],
  ["local", "off", 0, 0],
  ["archive", "seasonal only", 0, 0],
] as const)(
  "respects %s observation with measurement %s on day 14 + %i ms",
  (section, state, offset, excluded) => {
    delayedView(section);
    clock(14, 2 + offset);
    if (state === "off") vi.stubEnv("DISCOVER_MEASUREMENT", "");
    if (state === "seasonal only") vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "");
    removeShow(id);
    const report = read();
    expect(section === "archive" ? report.archive.total : report.total).toMatchObject({
      starts14: { excluded },
      feedback: { adds14: 0, earlyDrops14: 0, dismissals14: 0 },
    });
  },
);
