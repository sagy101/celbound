import { ZodError } from "zod";
import { existsSync } from "node:fs";
import { randomInt, randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { cinemaEnabled } from "../../lib/cinema-enabled";
import { cinemaGrant, cinemaPrefix, cinemaSearchKey, cinemaSearchPrefix } from "./cinema-consent";
import { getDatabase } from "../../db/client";
import { bindingPath, matchesBinding, rotateBinding } from "./binding";
import { researchEvent, type Payload } from "./events";
import {
  researchControl,
  researchChange,
  type ResearchChange,
  type ResearchControl,
  type ResearchStatus,
  type Scope,
} from "./model";

type DB = ReturnType<typeof getDatabase>;
const key = "research/control";
const day = 86400000;
const diagnostic =
  "key GLOB 'discover/issue/*' OR key GLOB 'discover/view/*' OR key GLOB 'discover/follow/*'";
const events = "key GLOB 'research/event/*'";

function save(db: DB, state: ResearchControl) {
  db.$client
    .prepare(
      "INSERT INTO kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    )
    .run(key, JSON.stringify(researchControl.parse(state)));
}
function load(db: DB) {
  const raw = db.$client
    .prepare<[string], { value: string }>("SELECT value FROM kv WHERE key=?")
    .get(key);
  if (!raw) return null;
  return researchControl.parse(JSON.parse(raw.value));
}
function bound(db: DB, state: ResearchControl) {
  return matchesBinding(dirname(db.$client.name), state.binding);
}
function clearDiagnostics(db: DB) {
  db.$client.exec("DELETE FROM kv WHERE " + diagnostic);
}
function rotate(db: DB, state: ResearchControl) {
  state.revision =
    state.revision === Number.MAX_SAFE_INTEGER ? randomInt(2 ** 40, 2 ** 47) : state.revision + 1;
  state.binding = randomUUID();
  save(db, state);
  // A crash between the two commits disables research on the next read.
  rotateBinding(dirname(db.$client.name), state.binding);
}
// Consent lives on the launch so a later checkpoint cannot join a new period.
// Only detach grants that no longer exist. Older databases have no session table.
function unlinkPlayback(db: DB) {
  if (
    !db.$client
      .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='playback_session'")
      .get()
  )
    return;
  db.$client
    .prepare(
      `UPDATE playback_session SET consent=NULL
       WHERE consent IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM kv WHERE key=? || playback_session.consent AND value='1'
       )`,
    )
    .run(cinemaPrefix);
}

function erase(db: DB, state: ResearchControl) {
  clearDiagnostics(db);
  db.$client.exec("DELETE FROM kv WHERE key GLOB 'research/*'");
  unlinkPlayback(db);
  state.intervals = [];
  rotate(db, state);
}

// A restored revision must not allow a delayed Start from the original installation.
function resetRestored(db: DB) {
  erase(db, { revision: randomInt(2 ** 40, 2 ** 47), binding: randomUUID(), intervals: [] });
}

function granted(db: DB, id: string) {
  return !!db.$client.prepare(cinemaGrant).get(cinemaPrefix + id);
}

function searchGranted(db: DB, id: string) {
  return !!db.$client.prepare(cinemaGrant).get(cinemaSearchKey(id));
}

function purgeUnbound(db: DB, ids: string[]) {
  const grants = ids.flatMap((id) => [cinemaPrefix + id, cinemaSearchKey(id)]);
  db.$client
    .prepare(
      "DELETE FROM kv WHERE (key GLOB ? OR key GLOB ?) AND key NOT IN (SELECT value FROM json_each(?))",
    )
    .run(cinemaPrefix + "*", cinemaSearchPrefix + "*", JSON.stringify(grants));
  unlinkPlayback(db);
  db.$client
    .prepare(
      "DELETE FROM kv WHERE " +
        events +
        ` AND CASE WHEN json_valid(value) THEN
            json_type(value,'$.at') IS NOT 'integer'
            OR json_extract(value,'$.at') NOT BETWEEN 0 AND 8640000000000000
            OR coalesce(json_extract(value,'$.interval'),'') NOT IN (SELECT value FROM json_each(?))
          ELSE 1 END`,
    )
    .run(JSON.stringify(ids));
}

export function sweepResearch(db = getDatabase()) {
  db.$client
    .transaction(() => {
      let state: ResearchControl | null;
      try {
        state = load(db);
      } catch (error) {
        if (!(error instanceof SyntaxError || error instanceof ZodError)) throw error;
        // Neither consent nor a retention deadline can be established.
        console.error("Invalid research settings. Clearing research and switching collection off.");
        resetRestored(db);
        return;
      }
      const now = Date.now();
      if (!state) {
        if (existsSync(bindingPath(dirname(db.$client.name)))) {
          resetRestored(db);
        } else {
          clearDiagnostics(db);
          purgeUnbound(db, []);
        }
        return;
      }
      if (!bound(db, state)) {
        resetRestored(db);
        return;
      }
      for (const [prefix, age] of [
        ["discover/issue/", 1],
        ["discover/view/", 89],
        ["discover/follow/", 89],
      ] as const) {
        const first = new Date(now - age * day).toISOString().slice(0, 10);
        db.$client.prepare("DELETE FROM kv WHERE key>=? AND key<?").run(prefix, prefix + first);
      }
      const expired = state.intervals.filter((p) => p.expiresAt <= now);
      if (expired.length) {
        if (expired.some((p) => p.until === null)) clearDiagnostics(db);
        state.intervals = state.intervals.filter((p) => p.expiresAt > now);
        rotate(db, state);
      }
      purgeUnbound(
        db,
        state.intervals.map((p) => p.id),
      );
    })
    .immediate();
}

function status(db: DB, state: ResearchControl | null): ResearchStatus {
  const intervals = state?.intervals ?? [];
  const current = intervals.find((p) => p.until === null);
  const now = Date.now();
  // Keep the readiness command’s view clock. Stopped periods retain their records but
  // cannot accrue more follow-up. The two windows overlap and count repeated views.
  const stats = db.$client
    .prepare<
      [number, number, string | null, number],
      Pick<ResearchStatus, "count" | "lastAt" | "editions" | "viewsUnder14" | "viewsUnder30">
    >(
      `SELECT count(*) AS count, max(at) AS lastAt, count(DISTINCT edition) AS editions,
         count(*) FILTER (WHERE viewAt > ?) AS viewsUnder14,
         count(*) FILTER (WHERE viewAt > ?) AS viewsUnder30
       FROM (
         SELECT value ->> '$.at' AS at, value ->> '$.payload.edition' AS edition,
           CASE WHEN value ->> '$.payload.kind' = 'exposure'
             AND value ->> '$.payload.observation.type' IN ('dwell','action')
             AND value ->> '$.interval' = ? AND value ->> '$.at' <= ?
             THEN value ->> '$.at' END AS viewAt
         FROM kv WHERE ${events}
       )`,
    )
    .get(now - 14 * day, now - 30 * day, current?.id ?? null, now);
  if (!stats) throw Error("Missing research summary");
  const expected = intervals.reduce((n, p) => n + p.count, 0);
  return {
    ...stats,
    revision: state?.revision ?? 0,
    active: !!current,
    ...(current &&
      granted(db, current.id) && {
        cinema: true,
        ...(searchGranted(db, current.id) && { cinemaSearch: true }),
      }),
    archive: current?.archive ?? false,
    interactions: current?.interactions ?? false,
    providers: current?.providers ?? false,
    days: current?.days ?? 90,
    since: current?.since ?? null,
    expiresAt: intervals.length ? Math.min(...intervals.map((p) => p.expiresAt)) : null,
    gaps: intervals.reduce((n, p) => n + p.gaps, Math.abs(expected - stats.count)),
  };
}
export function researchStatus(db = getDatabase()) {
  return db.$client
    .transaction(() => {
      sweepResearch(db);
      return status(db, load(db));
    })
    .immediate();
}
export function changeResearch(input: ResearchChange, db = getDatabase()) {
  const data = researchChange.parse(input);
  sweepResearch(db);
  return db.$client
    .transaction(() => {
      const state: ResearchControl = load(db) ?? {
        revision: 0,
        binding: randomUUID(),
        intervals: [],
      };
      const current = state.intervals.find((p) => p.until === null);
      if (
        state.revision !== data.revision ||
        (data.action === "start" && current) ||
        (data.action === "stop" && !current)
      )
        throw Error("Research settings changed. Reload and try again.");
      const now = Date.now();
      if (data.action === "delete") erase(db, state);
      else {
        clearDiagnostics(db);
        if (data.action === "start") {
          const id = randomUUID();
          if (data.cinema) {
            if (!cinemaEnabled()) throw Error("Cinema is disabled.");
            const grant = db.$client.prepare("INSERT INTO kv(key,value) VALUES(?, '1')");
            grant.run(cinemaPrefix + id);
            if (data.cinemaSearch) grant.run(cinemaSearchKey(id));
          }
          state.intervals.push({
            id,
            since: now,
            until: null,
            expiresAt: now + data.days * day,
            notice: 1,
            days: data.days,
            archive: data.archive,
            interactions: data.interactions,
            providers: data.providers ?? false,
            members: db.$client
              .prepare<[], { tmdb_id: number }>("SELECT tmdb_id FROM show ORDER BY tmdb_id")
              .all()
              .map((row) => row.tmdb_id),
            count: 0,
            bytes: 0,
            gaps: 0,
          });
        } else if (current) current.until = Math.max(current.since, now);
        rotate(db, state);
      }
      return status(db, state);
    })
    .immediate();
}

function allowed(db: DB, state: ResearchControl, scope: Scope) {
  const now = Date.now();
  return state.intervals.find(
    (p) =>
      p.until === null &&
      p.since <= now &&
      now < p.expiresAt &&
      (scope === "seasonal" ||
        scope === "library" ||
        (scope === "cinema" ? cinemaEnabled() && granted(db, p.id) : p[scope])),
  );
}

export function interval(scope: Scope, db = getDatabase()): string | null {
  return activePeriod(scope, db)?.id ?? null;
}

export function cinemaSearchInterval(db = getDatabase()): string | null {
  return activePeriod("cinemaSearch", db)?.id ?? null;
}

export function activePeriod(scope: Scope | "cinemaSearch", db = getDatabase()) {
  try {
    const state = load(db);
    if (!state || !bound(db, state)) return null;
    const current = allowed(db, state, scope === "cinemaSearch" ? "cinema" : scope);
    if (!current || (scope === "cinemaSearch" && !searchGranted(db, current.id))) return null;
    return { id: current.id, since: current.since };
  } catch {
    console.error("Recommendation research unavailable. Check private storage.");
    return null;
  }
}

export function researchGap(db = getDatabase()) {
  try {
    db.$client
      .transaction(() => {
        const state = load(db);
        if (!state || !bound(db, state)) return;
        const period = allowed(db, state, "library");
        if (!period) return;
        period.gaps++;
        save(db, state);
      })
      .immediate();
  } catch {
    console.error("Could not record a research gap. Check private storage.");
  }
}

// Isolate optional observations in a savepoint when the caller owns the transaction.
export function record(
  scope: Scope,
  make: () => Payload | null,
  expected?: string | null,
  db = getDatabase(),
) {
  if (expected === null) return;
  try {
    return db.$client
      .transaction(() => {
        const state = load(db);
        if (!state || !bound(db, state)) return;
        const period = allowed(db, state, scope);
        if (!period || (expected !== undefined && period.id !== expected)) return;
        const payload = make();
        if (!payload) return;
        if (
          (payload.kind === "cinema-search" || payload.kind === "cinema-selection") &&
          (scope !== "cinema" || expected === undefined || !searchGranted(db, period.id))
        )
          return;
        if (payload.kind === "exposure" && payload.section === "archive" && !period.archive) return;
        if (
          payload.kind === "provider" &&
          payload.provider === "mal" &&
          payload.section === "archive" &&
          !period.archive
        )
          return;
        const event = researchEvent.parse({
          version: 1,
          id: randomUUID(),
          at: Date.now(),
          interval: period.id,
          scope,
          payload,
        });
        if (event.at < period.since || event.at >= period.expiresAt) return;
        const value = JSON.stringify(event);
        const bytes = Buffer.byteLength(value);
        const retained = state.intervals.reduce((n, p) => n + (p.bytes ?? 0), 0);
        if (
          bytes > 2 * 1024 * 1024 ||
          retained + bytes > 128 * 1024 * 1024 ||
          period.count >= 50000
        )
          throw Error("Research storage limit");
        db.$client
          .prepare("INSERT INTO kv(key,value) VALUES(?,?)")
          .run("research/event/" + event.id, value);
        period.count++;
        period.bytes = (period.bytes ?? 0) + bytes;
        save(db, state);
        return true;
      })
      .immediate();
  } catch {
    researchGap(db);
  }
}
