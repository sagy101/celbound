import { singleMark } from "../../show/single-mark.ts";
import { feedbackSummary, type Feedback } from "./follow-up.ts";
import type { View } from "./receipt.ts";
import { retained } from "./retained.ts";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

const day = 86400000;
const date = (at: number) => new Date(at).toISOString().slice(0, 10);
const mark = z.object({
  season: z.int().positive(),
  episode: z.int().positive(),
  changed: z.string(),
  source: z.enum(["manual", "import", "crunchyroll"]),
  single: singleMark.nullable(),
  advance: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.int().positive())
    .nullable(),
});

type Result = "pending" | "excluded" | "hit" | "miss";
interface Outcome {
  week: string;
  start: Result;
  continuation?: Result;
}

function membership(db: DatabaseSync, asOf: number) {
  const receiptTime = z
    .string()
    .regex(/^(0|[1-9]\d*)$/)
    .transform(Number)
    .pipe(z.int().max(asOf))
    .nullable();
  const lookup = db.prepare(`
    SELECT (SELECT added_at FROM show WHERE tmdb_id = ?) AS added,
           (SELECT value FROM kv WHERE key = ?) AS receipt`);
  return (id: number, seen: number, memberAt?: number, firstMark?: number) => {
    const row = lookup.get(id, "discover/add/" + String(id));
    if (!row) throw Error("Missing membership result");
    const receipt = receiptTime.parse(row.receipt);
    if (row.added === null) return receipt !== null || memberAt !== undefined;
    const value = z.string().parse(row.added);
    const added = Date.parse(value);
    if (!Number.isFinite(added) || added > asOf || new Date(added).toISOString() !== value)
      throw Error("Invalid membership date");
    if (firstMark !== undefined && firstMark < added) return true;
    // Discover writes its first Add receipt after inserting the membership.
    // Any earlier membership evidence proves a removal and a later re-add.
    return (
      added <= seen ||
      (memberAt !== undefined && memberAt < added) ||
      (receipt !== null && receipt < added)
    );
  };
}

function history(db: DatabaseSync, asOf: number) {
  const marks = db.prepare(`
    SELECT e.season_number AS season, e.episode_number AS episode,
           w.changed_at AS changed, w.source, k.value AS single, a.value AS advance
    FROM episode e JOIN watch_state w ON e.tmdb_id = w.episode_id
    LEFT JOIN kv k ON k.key = 'watch.single/' || w.changed_at
    LEFT JOIN kv a ON w.source = 'manual' AND a.key = 'watch.advance/' || w.changed_at
    WHERE e.show_id = ? AND e.season_number > 0 AND e.episode_number > 0 AND w.watched = 1
    ORDER BY w.changed_at, e.tmdb_id`);
  const priorOrRemoved = membership(db, asOf);
  return ({ tmdbId, at }: View, memberAt: number | undefined, readded: boolean): Outcome => {
    const startBy = at + 14 * day;
    const continueBy = at + 30 * day;
    const rows = marks.all(tmdbId).map((row) => {
      const m = mark.parse(row);
      const revision = Date.parse(m.changed);
      if (m.single && m.advance !== null) throw Error("Conflicting watch provenance");
      const time = revision - (m.single?.advance ?? m.advance ?? 0);
      if (
        m.source === "manual" &&
        (new Date(revision).toISOString() !== m.changed || time < 0 || time > asOf)
      )
        throw Error("Invalid watch revision");
      return { ...m, time };
    });
    const [first] = rows;
    const week = date(at - ((new Date(at).getUTCDay() + 6) % 7) * day);
    // Without provenance for the first regular mark, a later single is not a known start.
    if (
      priorOrRemoved(tmdbId, at, memberAt, first?.time) ||
      readded ||
      rows.some((r) => r.source !== "manual") ||
      (first && (first.time <= at || (!first.single && first.time <= startBy)))
    )
      return { week, start: "excluded" };
    if (asOf < startBy) return { week, start: "pending" };
    if (!first || first.time > startBy) return { week, start: "miss" };
    const second = rows.find((r) => r.season !== first.season || r.episode !== first.episode);
    const started: Outcome = { week, start: "hit" };
    if (asOf < continueBy) return { ...started, continuation: "pending" };
    if (!second || second.time > continueBy) return { ...started, continuation: "miss" };
    return {
      ...started,
      continuation: second.single && second.time > first.time ? "hit" : "excluded",
    };
  };
}

function metric(states: (Result | undefined)[]) {
  const count = (state: Result) => states.filter((s) => s === state).length;
  const hits = count("hit");
  const eligible = hits + count("miss");
  return {
    eligible,
    hits,
    excluded: count("excluded"),
    pending: count("pending"),
    rate: eligible ? hits / eligible : null,
  };
}

function watchMetrics(group: Outcome[]) {
  return {
    starts14: metric(group.map((r) => r.start)),
    continuation30: metric(group.map((r) => r.continuation)),
  };
}

type Measured = Outcome & { feedback: Feedback; mixedReceipts: boolean };
function summary(group: Measured[]) {
  return { titles: group.length, feedback: feedbackSummary(group), ...watchMetrics(group) };
}

function byFirstReceipt(group: Measured[]) {
  const counts = (rows: Measured[]) => ({ titles: rows.length, ...watchMetrics(rows) });
  return {
    withReceipt: counts(group.filter((r) => !r.mixedReceipts && r.feedback !== null)),
    withoutReceipt: counts(group.filter((r) => !r.mixedReceipts && r.feedback === null)),
    mixedReceipts: counts(group.filter((r) => r.mixedReceipts)),
  };
}

// Include empty cells for every valid combination. The first seasonal pick
// appears without the lead treatment when sequels lead the page.
const deliveries = [
  { requested: "local", served: "local", fallback: null },
  { requested: "claude", served: "claude", fallback: null },
  { requested: "claude", served: "local", fallback: "unavailable" },
  { requested: "claude", served: "local", fallback: "shorter" },
] as const;
const placements = [
  { position: 1, lead: true },
  ...Array.from({ length: 6 }, (_, i) => ({ position: i + 1, lead: false })),
];

function attribution(rows: (Measured & { view: View })[]) {
  function by(key: "requested" | "served") {
    return {
      local: summary(rows.filter((r) => r.view[key] === "local")),
      claude: summary(rows.filter((r) => r.view[key] === "claude")),
    };
  }
  return {
    requested: by("requested"),
    served: by("served"),
    deliveries: deliveries.map((path) => {
      const group = rows.filter(
        ({ view }) =>
          view.requested === path.requested &&
          view.served === path.served &&
          view.fallback === path.fallback,
      );
      return {
        ...path,
        ...summary(group),
        placements: placements.map(({ position, lead }) => ({
          position,
          lead,
          ...summary(group.filter(({ view }) => view.position === position && view.lead === lead)),
        })),
      };
    }),
  };
}

export function outcomes(db: DatabaseSync, asOf: number, continuousSince?: number) {
  if (continuousSince !== undefined) z.int().nonnegative().max(asOf).parse(continuousSince);
  const { seasonal, earlier, shared, withheld, firstPublicationDay } = retained(
    db,
    asOf,
    continuousSince,
  );
  const { first, ambiguous } = seasonal;
  const score = history(db, asOf);
  function measure(group: typeof first) {
    return [...group.values()].map(({ view, feedback, mixedReceipts, memberAt, readded }) => ({
      view,
      ...score(view, memberAt, readded),
      feedback,
      mixedReceipts,
    }));
  }
  const rows = measure(first);
  const archive = measure(earlier.first);
  const placed = archive.filter(({ view }) => !earlier.ambiguous.has(view.tmdbId));
  const credited = rows.filter(({ view }) => !ambiguous.has(view.tmdbId));
  const breakdown = attribution(credited);
  function methods(key: "requested" | "served") {
    const { local, claude } = breakdown[key];
    return { local: local.titles, claude: claude.titles };
  }
  return {
    version: 1,
    source: "retained-state",
    verdict: "inconclusive",
    apiCalls: 0,
    costUsd: 0,
    asOf: new Date(asOf).toISOString(),
    ...(continuousSince === undefined
      ? {}
      : {
          continuousSince: new Date(continuousSince).toISOString(),
          withheld,
          observation: {
            firstPublicationDay,
            // A view at resumption can belong to yesterday's publication even after cleanup.
            resumptionMayHaveExpired: date(continuousSince - day) < firstPublicationDay,
            cleanOutcomes: null,
            limits:
              "Rolling counts only. Mixed receipts mean only some views tied for first have feedback records. For ties across publication days, feedback.tracked uses the earlier publication and can include a mixed title. Only titles with a feedback record for every first view count toward withReceipt.titles. Expiry can promote repeats even with zero expired rows. Neither a resumption time nor a feedback receipt proves first exposure or uninterrupted observation.",
            seasonal: byFirstReceipt(rows),
            archive: byFirstReceipt(archive),
          },
        }),
    scope:
      "First retained view per title across both sections, excluding simultaneous cross-section ties, in 90 UTC publication days. Weeks start Monday UTC. Archive totals are separate from seasonal totals. Both clocks begin at exposure. Only 14-day starters enter 30-day continuation." +
      (continuousSince === undefined
        ? ""
        : " Only first views at or after continuousSince are scored. Withheld counts cover earlier first views after resolving ties. Shared and expired counts describe the snapshot before this filter."),
    limits:
      "Observational only. Tied first views in one section count once. Conflicts in displayed position, lead placement, requested policy or fallback reason exclude a title from placement counts and, for seasonal picks, policy attribution. Counts retained manual single regular episodes. Known prior membership and ambiguous watch history are excluded. Removals without an Add receipt can go undetected. A miss means no qualifying mark remains. Lost views, removals and overwritten marks can change these figures. Feedback maturity measures elapsed time only. Missing or interrupted observations do not imply rejection.",
    coverage: {
      titles: rows.length,
      expired: seasonal.expired,
      repeatedTitles: seasonal.repeated.size,
      changedRequests: seasonal.changed.size,
      ambiguousTitles: ambiguous.size,
      fallbacks: credited.filter(({ view }) => view.fallback).length,
      requested: methods("requested"),
      served: methods("served"),
      leads: credited.filter(({ view }) => view.lead).length,
      positions: Array.from(
        { length: 6 },
        (_, i) => credited.filter(({ view }) => view.position === i + 1).length,
      ),
    },
    shared,
    archive: {
      total: summary(archive),
      repeatedTitles: earlier.repeated.size,
      ambiguousTitles: earlier.ambiguous.size,
      expired: earlier.expired,
      firstSix: summary(placed.filter(({ view }) => view.position <= 6)),
      later: summary(placed.filter(({ view }) => view.position > 6)),
    },
    total: summary(rows),
    attribution: breakdown,
    weeks: [...new Set(rows.map((r) => r.week))].map((week) => ({
      week,
      ...summary(rows.filter((r) => r.week === week)),
    })),
  };
}
