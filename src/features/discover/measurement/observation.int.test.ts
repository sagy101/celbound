import { expect, it, vi } from "vitest";
import { getDatabase } from "../../../db/client";
import { changeEpisode } from "../../show/tracking";
import { recordView, registerIssue } from "./exposure";
import {
  archiveView,
  clock,
  day,
  expose,
  id,
  library,
  pick,
  read,
  start,
} from "./measurement-fixture";

it("warns when yesterday's issue at resumption can expire even after cleanup removes the evidence", () => {
  vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
  clock(-1, day - 1);
  archiveView();
  clock(0, 1);
  expose();
  clock(1);
  library(2);
  clock(2);
  changeEpisode(1, true);
  clock(3);
  changeEpisode(2, true);

  expect(read(88, start)).toMatchObject({
    withheld: { archive: 1 },
    total: { titles: 0 },
    observation: {
      firstPublicationDay: "2025-12-31",
      resumptionMayHaveExpired: false,
      cleanOutcomes: null,
    },
  });
  const later = {
    withheld: { archive: 0, seasonal: 0 },
    total: { titles: 1, starts14: { hits: 1 }, continuation30: { hits: 1 } },
    observation: {
      firstPublicationDay: "2026-01-01",
      resumptionMayHaveExpired: true,
      cleanOutcomes: null,
    },
  };
  expect(read(89, start)).toMatchObject({ ...later, archive: { expired: 1 } });
  clock(89);
  registerIssue(getDatabase(), [pick], "local");
  expect(read(89, start)).toMatchObject({ ...later, archive: { expired: 0 } });
  expect(read(89)).not.toHaveProperty("observation");
});

it.each([
  ["seasonal", true],
  ["seasonal", false],
  ["archive", true],
  ["archive", false],
] as const)(
  "separates %s starts by the first view's feedback receipt (starter tracked %s)",
  (section, tracked) => {
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
    const db = getDatabase();
    const issue = registerIssue(
      db,
      [pick, { id: 4, tmdbId: 5 }],
      section === "archive" ? "archive" : "local",
    );
    if (!issue) throw Error("Missing issue");
    for (const [position, card] of [
      [1, pick.id],
      [2, 4],
    ] as const) {
      recordView(db, { issue, id: card, position, lead: false, kind: "action" });
    }
    db.$client
      .prepare("DELETE FROM kv WHERE key GLOB ?")
      .run("discover/follow/*/" + String(tracked ? 5 : id));
    clock(1);
    // A later receipt cannot replace the first one, even across sections.
    if (section === "archive") expose();
    else archiveView();
    clock(2);
    library(2);
    clock(3);
    changeEpisode(1, true);
    clock(4);
    changeEpisode(2, true);
    const report = read(31, start);
    const total = section === "archive" ? report.archive.total : report.total;
    expect(total).toMatchObject({
      titles: 2,
      feedback: { tracked: 1 },
      starts14: { hits: 1, eligible: 2 },
      continuation30: { hits: 1 },
    });
    const hit = {
      titles: 1,
      starts14: { eligible: 1, hits: 1 },
      continuation30: { eligible: 1, hits: 1 },
    };
    const miss = {
      titles: 1,
      starts14: { eligible: 1, hits: 0 },
      continuation30: { eligible: 0, rate: null },
    };
    expect(report).toMatchObject({
      observation: {
        cleanOutcomes: null,
        [section]: { withReceipt: tracked ? hit : miss, withoutReceipt: tracked ? miss : hit },
      },
    });
  },
);

function publishPair(archive: boolean, todayFirst: boolean, delay = 0) {
  vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
  const db = getDatabase();
  for (const date of todayFirst ? [start, start - day] : [start - day, start]) {
    const issue = registerIssue(db, [pick], archive ? "archive" : "local", date);
    if (!issue) throw Error("Missing issue");
    recordView(
      db,
      { issue, id: pick.id, position: 1, lead: false, kind: "action" },
      date === start ? start + delay : start,
    );
  }
  return (date: number) =>
    db.$client
      .prepare("DELETE FROM kv WHERE key GLOB ?")
      .run("discover/follow/" + new Date(date).toISOString().slice(0, 10) + "/*");
}

it.each([false, true])("explains credit for tied first views (conflict %s)", (conflict) => {
  publishPair(false, false);
  if (conflict) expose(); // Same instant, different policy and lead placement.
  const report = read(30);
  const credit = conflict ? 0 : 1;
  expect(report.total.titles).toBe(1);
  expect(report.coverage).toMatchObject({
    ambiguousTitles: conflict ? 1 : 0,
    positions: [credit, 0, 0, 0, 0, 0],
    requested: { local: credit, claude: 0 },
    served: { local: credit, claude: 0 },
  });
  expect(report.limits).toMatch(/conflict.*placement.*seasonal.*policy/i);
});

it.each([
  ["seasonal", true],
  ["seasonal", false],
  ["archive", true],
  ["archive", false],
] as const)(
  "separates mixed receipts on tied %s views until expiry (today tracked %s)",
  (section, todayTracked) => {
    const remove = publishPair(section === "archive", todayTracked);
    remove(todayTracked ? start - day : start);
    clock(1);
    library(2);
    clock(2);
    changeEpisode(1, true);
    clock(3);
    changeEpisode(2, true);

    const report = read(30, start);
    const hit = { titles: 1, starts14: { hits: 1 }, continuation30: { hits: 1 } };
    expect(report.observation?.[section]).toMatchObject({
      withReceipt: { titles: 0 },
      withoutReceipt: { titles: 0 },
      mixedReceipts: hit,
    });
    const all = read(30);
    expect(report.total).toEqual(all.total);
    expect(report.archive).toEqual(all.archive);
    expect(report.attribution).toEqual(all.attribution);
    const total = section === "archive" ? report.archive.total : report.total;
    expect(total).toMatchObject({ ...hit, feedback: { tracked: todayTracked ? 0 : 1 } });
    expect(report.observation?.limits).toContain("feedback.tracked");
    expect(report.observation?.limits).toContain("withReceipt.titles");

    // Once yesterday's issue expires, only today's receipt status is knowable.
    const later = read(89, start);
    expect(later.observation).toMatchObject({
      resumptionMayHaveExpired: true,
      cleanOutcomes: null,
      [section]: {
        withReceipt: todayTracked ? hit : { titles: 0 },
        withoutReceipt: todayTracked ? { titles: 0 } : hit,
        mixedReceipts: { titles: 0 },
      },
    });
  },
);

it.each([
  [0, true, true],
  [0, false, false],
  [1, true, false],
  [1, false, true],
] as const)(
  "keeps ordinary receipt groups for a %i ms gap (tracked %s, %s)",
  (delay, old, current) => {
    const remove = publishPair(false, false, delay);
    if (!old) remove(start - day);
    if (!current) remove(start);
    expect(read(30, start).observation?.seasonal).toMatchObject({
      withReceipt: { titles: old ? 1 : 0 },
      withoutReceipt: { titles: old ? 0 : 1 },
    });
  },
);
