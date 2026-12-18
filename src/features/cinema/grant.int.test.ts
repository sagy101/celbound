import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { kv, shows } from "../../db/schema";
import type { LaunchTarget } from "../../lib/cinema";
import { cinemaQueue, cinemaSelected } from "../../tests/cinema-fixture";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { researchStatus } from "../research/store.server";
import { beginPlayback, checkpoint } from "./checkpoint.server";
import { issueGrant, revokeGrant, verifyGrant } from "./grant.server";

setupSuiteDatabase("cinema-grant-");
const owner = "current-browser-session";
const rows = () => getDatabase().select().from(kv).all();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  getDatabase().delete(shows).run();
  getDatabase().delete(kv).run();
});

it("issues separate opaque credentials without persisting a bearer or a signing key", () => {
  const first = issueGrant(owner);
  const second = issueGrant(owner);
  expect(first).toMatch(/^[0-9a-f]{64}$/);
  expect(second).toMatch(/^[0-9a-f]{64}$/);
  expect(first).not.toBe(second);
  const session = verifyGrant(owner, first);
  expect(session).toMatch(/^[0-9a-f]{64}$/);
  expect(session).not.toBe(first);
  expect(verifyGrant(owner, second)).not.toBe(session);
  const stored = JSON.stringify(rows());
  for (const secret of [owner, first, second, session]) expect(stored).not.toContain(secret);
  expect(researchStatus().count).toBe(0);
  expect(verifyGrant(owner, first)).toBe(session);
});

it("rejects a different login, a tampered grant and a replay after disconnect", () => {
  expect(() => issueGrant("")).toThrow();
  const grant = issueGrant(owner);
  const session = verifyGrant(owner, grant);
  expect(() => verifyGrant("second-login", grant)).toThrow();
  expect(() => verifyGrant(owner, session)).toThrow();
  expect(() => verifyGrant(owner, grant + "x")).toThrow();
  revokeGrant("second-login", grant);
  expect(verifyGrant(owner, grant)).toBe(session);
  revokeGrant(owner, grant);
  revokeGrant(owner, grant);
  expect(() => verifyGrant(owner, grant)).toThrow();
});

it("expires exactly two hours after issue even with activity and prunes only old grants", () => {
  const baseline = [
    { key: "research/cinema/period", value: "1" },
    { key: "settings.playback", value: "0" },
    { key: "cinema/grant-history/other", value: "0" },
  ];
  getDatabase().insert(kv).values(baseline).run();
  const start = Date.now();
  const old = issueGrant(owner);
  vi.setSystemTime(start + 7200000 - 1);
  const fresh = issueGrant(owner);
  expect(verifyGrant(owner, old)).toBeTruthy();
  vi.setSystemTime(start + 7200000);
  expect(() => verifyGrant(owner, old)).toThrow();
  const third = issueGrant("second-login");
  expect(verifyGrant(owner, fresh)).toBeTruthy();
  expect(verifyGrant("second-login", third)).toBeTruthy();
  expect(rows()).toHaveLength(baseline.length + 2);
  expect(rows()).toEqual(expect.arrayContaining(baseline));
});

it("rejects clock rollback and a damaged grant record", () => {
  const now = Date.now();
  const grant = issueGrant(owner);
  vi.setSystemTime(now - 1);
  expect(() => verifyGrant(owner, grant)).toThrow();
  vi.setSystemTime(now);
  getDatabase().update(kv).set({ value: "invalid" }).run();
  expect(() => verifyGrant(owner, grant)).toThrow();
});

function play(target: LaunchTarget, grant: string) {
  const sessionOwner = verifyGrant(owner, grant);
  const launch = beginPlayback(target, "a".repeat(64), sessionOwner, "ranges", () => target);
  if (!launch) throw Error("Missing session");
  return () =>
    checkpoint(
      sessionOwner,
      { session: launch.session, sequence: 1, event: "start", position: 0, duration: 100 },
      () => target,
      () => {
        throw Error("Unexpected watch mark");
      },
    );
}

it.each([false, true])("ends only the disconnected tab’s playback after pruning %s", (prune) => {
  getDatabase().$client.exec(`
    INSERT INTO show VALUES
      (3111,'Courier','Courier','',NULL,NULL,'Ended',NULL,'[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
    VALUES (31111,3111,1,1,'Start','2020-01-01'), (31112,3111,1,2,'End','2020-01-02');
  `);
  const first = issueGrant(owner);
  const one = play(cinemaQueue, first);
  expect(one()).not.toBeNull();
  const pending = play(cinemaSelected, first);
  if (prune) vi.setSystemTime(Date.now() + 7200000);
  const second = issueGrant(owner);
  const two = play(cinemaQueue, second);
  expect(one()).not.toBeNull();
  revokeGrant(owner, first);
  expect(one()).toBeNull();
  expect(pending()).toBeNull();
  expect(two()).not.toBeNull();
  expect(verifyGrant(owner, second)).toBeTruthy();
});
