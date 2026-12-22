import { expect, it } from "vitest";
import { getDatabase } from "../../../db/client";
import { kv } from "../../../db/schema";
import { researchEvent } from "../../research/events";
import { changeResearch, interval, researchStatus } from "../../research/store.server";
import { recordView, registerIssue } from "./exposure";
import { stopMeasurement } from "./measurement-fixture";

const spread = { theme: "Ecchi", page: 1 } as const;
const print = {
  section: "picks",
  kind: "surfaced",
  filtered: true,
  limit: null,
  lead: false,
  spread,
} as const;
const view = { kind: "action", lead: false, position: 1, spread } as const;
const pick = { id: 1, tmdbId: 101, themes: ["Ecchi" as const] };
const supplement = { ...pick, id: 3, tmdbId: 103, localFill: true as const };

function observations() {
  return getDatabase()
    .select()
    .from(kv)
    .all()
    .flatMap(({ key, value }) => {
      if (!key.startsWith("research/event/")) return [];
      const { payload, scope } = researchEvent.parse(JSON.parse(value));
      return payload.kind === "exposure" ? [{ scope, ...payload.observation }] : [];
    });
}

it.each(["local", "claude"] as const)(
  "distinguishes supplements from the %s opening even in a short issue",
  (ranking) => {
    const db = getDatabase();
    const issue = registerIssue(db, [pick], ranking, Date.now(), {
      categoryPicks: [supplement],
      expected: interval("seasonal"),
    });
    if (!issue) throw Error("Missing issue");
    recordView(db, { ...print, issue, ids: [1, 3] });
    recordView(db, { ...view, issue, id: 3, position: 2 });
    for (const theme of ["For You", "Adventure"] as const) {
      expect(() => {
        recordView(db, { ...view, issue, id: 3, spread: { theme, page: 1 } });
      }).toThrow();
    }
    expect(() => {
      recordView(db, { issue, id: 3, lead: true, position: 1, kind: "action" });
    }).toThrow();
    const extra = { animeId: 3, categoryOnly: true, localFill: true };
    expect(observations()).toMatchObject([
      { type: "published", cards: [{ animeId: 1 }, extra] },
      { type: "surfaced", spread, cards: [{ animeId: 1 }, extra] },
      { type: "action", spread, ...extra, position: 2, publishedPosition: 2 },
    ]);
    expect(
      db
        .select()
        .from(kv)
        .all()
        .some((r) => r.key.startsWith("discover/view/")),
    ).toBe(false);
  },
);

it("records a visible survivor from a later spread, then replenishment and an empty shelf", () => {
  const db = getDatabase();
  const picks = Array.from({ length: 18 }, (_, i) => ({ ...pick, id: i + 10, tmdbId: i + 110 }));
  const issue = registerIssue(db, picks, "claude", Date.now(), {
    expected: interval("seasonal"),
    categoryPicks: [supplement],
  });
  if (!issue) throw Error("Missing issue");
  recordView(db, { ...print, issue, ids: [27, 3] });
  recordView(db, { ...view, issue, id: 3, position: 2 });
  recordView(db, { ...print, issue, kind: "revised", ids: [] });
  recordView(db, { ...print, issue, kind: "revised", ids: [] });
  expect(observations().slice(1)).toMatchObject([
    { type: "surfaced", cards: [{ publishedPosition: 18 }, { publishedPosition: 19 }] },
    { type: "action", spread, categoryOnly: true, publishedPosition: 19 },
    { type: "revised", spread, cards: [] },
  ]);
  expect(() => {
    recordView(db, { ...view, issue, id: 3, position: 3 });
  }).toThrow();
  expect(() => {
    recordView(db, { ...print, issue, ids: [10, 11, 3] });
  }).toThrow();
  expect(() => {
    recordView(db, { ...view, issue, id: 3, spread: { ...spread, page: 2 } });
  }).toThrow();
});

it("records empty category coverage even when the only published cards are upcoming", () => {
  const db = getDatabase();
  const issue = registerIssue(db, [], "local", Date.now(), {
    expected: interval("seasonal"),
    upcoming: [pick],
  });
  if (!issue) throw Error("Missing issue");
  recordView(db, { ...print, issue, ids: [] });
  expect(observations().at(-1)).toMatchObject({ type: "surfaced", spread, cards: [] });
});

it("validates archive fills independently from the ordinary archive and respects separate consent", () => {
  const db = getDatabase();
  stopMeasurement();
  expect(registerIssue(db, [pick], "archive")).toBeNull();
  changeResearch({
    action: "start",
    revision: researchStatus().revision,
    archive: true,
    interactions: true,
    days: 90,
  });
  const issue = registerIssue(
    db,
    [{ ...pick, categoryEligible: false }, { id: 2, tmdbId: 102, themes: ["Sports"] }, supplement],
    "archive",
  );
  if (!issue) throw Error("Missing issue");
  const roster = { ...print, section: "archive" as const, issue, ids: [3] };
  const action = { ...view, issue, id: 3 };
  recordView(db, roster);
  recordView(db, action);
  recordView(db, { ...action, kind: "preview" });
  for (const invalid of [
    { id: 1 },
    { id: 2 },
    { lead: true },
    { position: 2 },
    { spread: { ...spread, page: 2 } },
    { spread: { theme: "For You" as const, page: 1 } },
  ]) {
    expect(() => {
      recordView(db, { ...action, ...invalid });
    }).toThrow();
  }
  for (const invalid of [
    { limit: 6 },
    { lead: true },
    { filtered: false },
    { kind: "revealed" as const },
  ]) {
    expect(() => {
      recordView(db, { ...roster, ...invalid });
    }).toThrow();
  }
  recordView(db, { ...roster, kind: "revised", ids: [] });
  recordView(db, { issue, id: 1, lead: false, position: 1, kind: "dwell" });
  expect(observations().slice(1)).toMatchObject([
    { scope: "archive", type: "surfaced", spread, cards: [{ animeId: 3, publishedPosition: 3 }] },
    { scope: "archive", type: "action", spread, position: 1, publishedPosition: 3 },
    { scope: "interactions", type: "preview", spread },
    { scope: "archive", type: "revised", spread, cards: [] },
    { scope: "archive", type: "dwell", animeId: 1 },
  ]);
  expect(researchStatus().gaps).toBe(0);
  stopMeasurement();
  expect(() => {
    recordView(db, action);
  }).toThrow();
});
it("keeps simultaneous archive and category rosters distinct without duplicate impressions", () => {
  const db = getDatabase();
  const issue = registerIssue(db, [pick], "archive");
  if (!issue) throw Error("Missing issue");
  for (let i = 0; i < 2; i++) {
    recordView(db, { issue, ...print, section: "archive", ids: [1] });
    recordView(db, {
      issue,
      section: "archive",
      kind: "surfaced",
      ids: [1],
      limit: 6,
      filtered: false,
      lead: false,
    });
  }
  expect(observations().slice(1)).toMatchObject([
    { type: "surfaced", spread, filtered: true },
    { type: "surfaced", filtered: false },
  ]);
});
