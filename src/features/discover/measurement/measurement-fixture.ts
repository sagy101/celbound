import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";
import { getDatabase } from "../../../db/client";
import { episodes, kv, shows } from "../../../db/schema";
import { hashPassphrase } from "../../../lib/passphrase";
import { changeResearch, researchStatus } from "../../research/store.server";
import { recordView, registerIssue } from "./exposure";
import { outcomes } from "./outcomes";

const dir = mkdtempSync(join(tmpdir(), "celbound-measure-"));
const start = Date.UTC(2026, 0, 1);
const day = 86400000;
const id = 901234;
const pick = { id: 321345, tmdbId: id };
const clock = (days: number, ms = 0) => vi.setSystemTime(start + days * day + ms);
beforeAll(async () => {
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase("test-only login"));
});
export function startMeasurement(archive = true) {
  changeResearch({
    action: "start",
    revision: researchStatus().revision,
    archive,
    interactions: false,
    days: 180,
  });
}

export function stopMeasurement() {
  changeResearch({ action: "stop", revision: researchStatus().revision });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Some diagnostics cover the prior publication day and expiry on day 90.
  clock(-1);
  startMeasurement();
  clock(0);
});
afterEach(() => {
  vi.useRealTimers();
  const db = getDatabase();
  db.delete(shows).run();
  db.delete(kv).run();
});
afterAll(() => {
  getDatabase().$client.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
function expose() {
  const db = getDatabase();
  const issue = registerIssue(db, [pick], "shorter");
  if (!issue) throw Error("Missing issue");
  recordView(db, { issue, id: pick.id, position: 1, lead: true, kind: "dwell" });
}
function library(length = 1, status = "Ended") {
  const db = getDatabase();
  const when = new Date().toISOString();
  db.insert(shows)
    .values({
      tmdbId: id,
      name: "Private",
      originalName: "",
      overview: "",
      tmdbStatus: status,
      genres: [],
      networks: [],
      addedAt: when,
      refreshedAt: when,
      lastActivityAt: when,
    })
    .run();
  for (let i = 1; i <= length; i++)
    db.insert(episodes)
      .values({
        tmdbId: i,
        showId: id,
        name: "",
        seasonNumber: 1,
        episodeNumber: i,
        airDate: "2020-01-01",
      })
      .run();
}
function read(days = 31, continuousSince?: number) {
  const db = new DatabaseSync(join(dir, "tracktv.sqlite"), { readOnly: true });
  try {
    return outcomes(db, start + days * day, continuousSince);
  } finally {
    db.close();
  }
}

function archiveView(position = 7) {
  const cards = Array.from({ length: 8 }, (_, i) =>
    i === 7 ? pick : { id: i + 1, tmdbId: i + 31 },
  );
  const issue = registerIssue(getDatabase(), cards, "archive");
  if (!issue) throw Error("Missing archive issue");
  recordView(getDatabase(), { issue, id: pick.id, position, lead: false, kind: "action" });
}

export { archiveView, clock, day, expose, id, library, pick, read, start };
