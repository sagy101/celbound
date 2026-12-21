import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { pilot, pilotLimit } from "../discover/evaluation/pilot";
import { pilotReadiness } from "../discover/evaluation/pilot-readiness";
import { publicationTime, type Frozen } from "../discover/evaluation/snapshot";
import { checkRatingConsent, researchEvent } from "./events";
import type { ResearchControl } from "./model";
import { checkedCatalog, reproduce } from "./projection-input";

type Interval = ResearchControl["intervals"][number];
const header = z.strictObject({
  key: z.string(),
  issue: z.uuid(),
  kind: z.enum(["ranking", "provider", "replay"]),
  publishedAt: z.int().nullable(),
});

// Read only publication headers. Outcome rows and deferred input bodies stay in SQLite.
function indexPublications(db: DatabaseSync, interval: string) {
  const publications = [];
  const issues = new Map<string, Partial<Record<"ranking" | "provider" | "replay", string>>>();
  for (const row of db
    .prepare(
      `SELECT key,value ->> '$.payload.kind' AS kind,
     value ->> '$.payload.issue' AS issue,value ->> '$.payload.publishedAt' AS publishedAt
   FROM kv WHERE key GLOB 'research/event/*' AND value ->> '$.interval'=?
     AND (value ->> '$.payload.kind' IN ('ranking','replay') OR
       (value ->> '$.payload.kind'='provider' AND value ->> '$.payload.provider'='anilist'))
   ORDER BY rowid`,
    )
    .iterate(interval)) {
    const { key, kind, issue, publishedAt } = header.parse(row);
    const refs = issues.get(issue) ?? {};
    if (refs[kind]) throw Error("Repeated companion");
    refs[kind] = key;
    issues.set(issue, refs);
    if (kind === "ranking") {
      if (publishedAt === null) throw Error("Missing publication time");
      publications.push({ issue, refs, publishedAt });
    }
  }
  if (issues.size !== publications.length) throw Error("Unbound companion");
  return publications.sort((a, b) => a.publishedAt - b.publishedAt);
}

export async function project(db: DatabaseSync, period: Interval, now: number) {
  if (!period.providers || period.gaps || period.bytes === undefined)
    throw Error("Unverified period");
  const publications = indexPublications(db, period.id);
  const get = db.prepare("SELECT value FROM kv WHERE key=?");
  const cases: Frozen[] = [];
  const aliases = new Map<number, number>();
  const editions = new Set<string>();
  const available = new Map<number, boolean>();
  let latest = -1,
    ties = 0,
    excluded = 0,
    deferred = 0;
  for (const { issue, refs, publishedAt } of publications) {
    if (editions.size >= pilotLimit && publishedAt > latest) {
      deferred++;
      continue;
    }
    if (latest === publishedAt) ties++;
    else available.clear();
    latest = publishedAt;
    function read(key: string | undefined) {
      if (!key) throw Error("Missing publication evidence");
      const raw = z.string().parse(get.get(key)?.value);
      const event = researchEvent.parse(JSON.parse(raw));
      checkRatingConsent(event, period.since);
      const { at, interval, payload } = event;
      if (
        JSON.stringify(JSON.parse(raw)) !== raw ||
        interval !== period.id ||
        at < publishedAt ||
        !("issue" in payload) ||
        payload.issue !== issue
      )
        throw Error("Invalid companion");
      return payload;
    }
    const ranking = read(refs.ranking),
      provider = read(refs.provider);
    if (
      ranking.kind !== "ranking" ||
      provider.kind !== "provider" ||
      provider.provider !== "anilist" ||
      ranking.cutoff < period.since ||
      ranking.cutoff > publishedAt
    )
      throw Error("Invalid publication");
    const current = checkedCatalog(ranking, provider);
    for (const c of current) {
      if (c.tmdbId === null) continue;
      const prior = aliases.get(c.animeId);
      if (prior !== undefined && prior !== c.tmdbId) throw Error("Conflicting release alias");
      aliases.set(c.animeId, c.tmdbId);
      if (!ranking.pool.includes(c.animeId) || ranking.stale.includes(c.animeId)) continue;
      const priorEligible = available.get(c.tmdbId);
      if (priorEligible !== undefined && (!priorEligible || ranking.edition === null))
        throw Error("Ambiguous skipped publication");
      available.set(c.tmdbId, ranking.edition !== null);
    }
    if (ranking.edition === null) {
      if (refs.replay || ranking.slots.length) throw Error("Unexpected skipped ballot");
      excluded++;
      continue;
    }
    const replay = read(refs.replay);
    if (replay.kind !== "replay") throw Error("Expected replay evidence");
    cases.push(await reproduce(ranking, provider, replay, current));
    editions.add(ranking.edition);
  }
  const common = { independentGroups: null, confirmationReady: false, excluded, ties, deferred };
  if (!cases.length)
    return {
      summary: {
        version: 1,
        ...common,
        included: 0,
        remaining: pilotLimit,
        repeated: 0,
        mature14: 0,
        mature30: 0,
        sha256: null,
      },
      files: null,
    };
  const { manifest, counts } = await pilot(cases);
  const cutoff = period.until ?? now;
  const mature = (days: number) =>
    manifest.cases.filter((c) => publicationTime(c) + days * 86400000 <= cutoff).length;
  const summary = {
    ...(await pilotReadiness(manifest)),
    ...common,
    repeated: counts.duplicate,
    mature14: mature(14),
    mature30: mature(30),
    sha256: manifest.sha256,
  };
  return {
    summary,
    files: {
      "manifest.json": JSON.stringify(manifest) + "\n",
      "bindings.json":
        JSON.stringify({ version: 1, sha256: manifest.sha256, bindings: [...aliases] }) + "\n",
    },
  };
}
