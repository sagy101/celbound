import { createHash } from "node:crypto";
import { z } from "zod";
import { choosePicks } from "../../../domain/recommend/rank";
import { updateProfile, withContext } from "../../../domain/taste/profile";

const id = z.int().positive();
const instant = z.int().nonnegative();
const trait = z.string().regex(/^(Tag|Genre|Studio|Source|Format|Length): .{1,80}$/);
const features = z.record(trait, z.number().min(0).max(1));
const event = z
  .strictObject({
    key: z.string().min(1),
    source: z.enum(["manual", "vote", "dismiss", "add"]),
    family: id.optional(),
    manualKind: z.enum(["finished", "early_drop"]).optional(),
    features,
    at: instant,
    weight: z.number(),
  })
  .refine(
    (e) =>
      !e.manualKind ||
      (e.source === "manual" && (e.manualKind === "finished" ? e.weight > 0 : e.weight < 0)),
    "Invalid manual evidence",
  );
const candidate = z.strictObject({
  id,
  tmdbId: id.nullable(),
  genres: z.array(z.string().min(1)),
  features,
  quality: z.number().min(0).max(100),
  anilistAt: instant.optional(),
  popularity: z.int().nonnegative(),
  recommended: z.boolean(),
  connection: z.enum(["finished", "caught-up", "unknown", "none"]).optional(),
  mal: z
    .strictObject({ mean: z.number().min(1).max(10), votes: z.int().positive(), at: instant })
    .optional(),
});
const snapshot = z.strictObject({
  caseId: id,
  cutoff: instant,
  publishedAt: instant.optional(),
  candidates: z.array(candidate),
  events: z.array(event),
  context: z.record(trait, z.number()).optional(),
  // Catalog and exclusions are frozen before selection. Stale marks a late exclusion at publication.
  library: z.array(id),
  dismissed: z.array(id),
  sequels: z.array(id),
  stale: z.array(id),
});
export type Snapshot = z.infer<typeof snapshot>;

export function activeSignal(event: Snapshot["events"][number]) {
  return event.weight !== 0 && Object.values(event.features).some((r) => r > 0);
}

export function validateFeedback(events: Snapshot["events"]) {
  if (
    events.some(
      (e) => (e.source === "add" && e.weight < 0) || (e.source === "dismiss" && e.weight > 0),
    )
  )
    throw Error("Invalid feedback direction");
}

// Historical files used a single timestamp. New captures freeze the profile
// before ranking and start the observation window after the final exclusions.
export function publicationTime(s: Snapshot) {
  return s.publishedAt ?? s.cutoff;
}

function unique(ids: string[] | number[], kind: string) {
  if (new Set<string | number>(ids).size !== ids.length)
    throw Error("Repeated " + kind + " in evaluation");
}

type Candidate = Snapshot["candidates"][number];
function eligibleFor(s: Snapshot, c: Candidate) {
  return (
    c.tmdbId !== null &&
    !s.library.includes(c.tmdbId) &&
    !s.dismissed.includes(c.id) &&
    !s.sequels.includes(c.id)
  );
}
export function selectionPool(s: Snapshot) {
  return s.candidates.filter((c) => eligibleFor(s, c));
}
export function publishable(s: Snapshot) {
  return selectionPool(s).filter((c) => !s.stale.includes(c.id));
}
export function prepare(s: Snapshot) {
  const weights = withContext(updateProfile(undefined, s.events, s.cutoff), s.context);
  const eligible = selectionPool(s).map((c) => ({
    ...c,
    recommendedBy: c.recommended ? "matched" : null,
  }));
  const slots = choosePicks(eligible, weights, 30).map((p) => p.id);
  return { eligible, weights, slots };
}

export function digest(data: object) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

// Preserve candidate order as well as the exact slot-to-catalog mapping used by recorded draws.
export function freeze(input: object) {
  const cases = z.array(snapshot).min(1).parse(input);
  unique(
    cases.map((s) => s.caseId),
    "case",
  );
  const slots = cases.map((s) => {
    if (publicationTime(s) < s.cutoff) throw Error("Publication before input cutoff");
    unique(
      s.candidates.map((c) => c.id),
      "catalog ID",
    );
    unique(
      s.candidates.flatMap((c) => c.tmdbId ?? []),
      "canonical alias",
    );
    unique(
      s.events.map((e) => e.key),
      "event",
    );
    for (const c of s.candidates) {
      unique(c.genres, "genre");
      if (c.connection !== undefined) {
        const linked = c.connection !== "none";
        if (linked !== c.recommended) throw Error("Contradictory recommendation source");
      }
      if ((c.mal && c.mal.at > s.cutoff) || (c.anilistAt !== undefined && c.anilistAt > s.cutoff))
        throw Error("Future audience score");
    }
    validateFeedback(s.events);
    if (s.events.some((e) => e.at > s.cutoff)) throw Error("Future event in evaluation");
    return prepare(s).slots;
  });
  const data = { version: 1, cases, slots };
  return { ...data, sha256: digest(data) };
}
export type Frozen = ReturnType<typeof freeze>;
export function readFrozen(text: string) {
  const saved = z
    .strictObject({
      version: z.literal(1),
      cases: z.array(snapshot),
      slots: z.array(z.array(id)),
      sha256: z.hash("sha256"),
    })
    .parse(JSON.parse(text));
  verify(saved);
  const current = freeze(saved.cases);
  if (current.sha256 !== saved.sha256) throw Error("Shortlist drift. Freeze a new snapshot.");
  return current;
}

export const draw = z.union([
  z.strictObject({ order: z.array(id).min(2).max(30) }),
  z.strictObject({ failure: z.enum(["timeout", "invalid", "transport", "budget"]) }),
]);
const outcome = z.strictObject({
  caseId: id,
  start: z
    .strictObject({
      id,
      at: instant,
      source: z.literal("manual"),
      action: z.literal("episode"),
      seasonNumber: id,
      episodeNumber: id,
      priorWatches: z.literal(0),
      undone: z.literal(false),
    })
    .nullable(),
  followedThrough: instant,
  draws: z.array(draw),
});
export type Outcome = z.infer<typeof outcome>;

export function verify(saved: Frozen) {
  const { version, cases, slots, sha256 } = saved;
  if (digest({ version, cases, slots }) !== sha256) throw Error("Changed snapshot or slot order");
}

export const windowMs = 14 * 86400000;

// Identity can outlive the 14-day credit window. Earlier observations
// resolve aliases for validation only. They never repair an unmapped pool.
function identityAtStart(cases: Snapshot[], start: NonNullable<Outcome["start"]>) {
  let known: number | undefined;
  for (const s of cases) {
    if (publicationTime(s) >= start.at) continue;
    const id = s.candidates.find((c) => c.id === start.id)?.tmdbId;
    if (!id) continue;
    if (known && known !== id) throw Error("Conflicting series mappings before start");
    known = id;
  }
  return known;
}

// Index every publishable candidate, including titles outside the model
// shortlist. Frozen case order breaks ties between equivalent publications.
export function editionIndex(cases: Snapshot[]) {
  const entries = new Map<number, { caseId: number; id: number; at: number; cutoff: number }[]>();
  for (const s of cases) {
    for (const { tmdbId, id } of publishable(s)) {
      if (tmdbId === null) continue;
      const rows = entries.get(tmdbId) ?? [];
      rows.push({ caseId: s.caseId, id, at: publicationTime(s), cutoff: s.cutoff });
      entries.set(tmdbId, rows);
    }
  }
  for (const rows of entries.values()) {
    rows.sort((a, b) => a.at - b.at);
    // The final alias wins a publication tie, but every copy supplies
    // membership evidence. Carry the latest selection cutoff to that alias.
    for (const [i, row] of rows.entries()) {
      const previous = rows[i - 1];
      if (previous?.at === row.at) row.cutoff = Math.max(previous.cutoff, row.cutoff);
    }
  }
  return {
    series: entries.keys(),
    latest: (tmdbId: number, at: number) =>
      entries.get(tmdbId)?.findLast((row) => row.at < at && at <= row.at + windowMs),
  };
}

// Keep missed retrievals diagnostic, but never let them displace a qualifying edition.
function attribution(cases: Snapshot[]) {
  const index = editionIndex(cases);
  return (s: Snapshot, start: NonNullable<Outcome["start"]>) => {
    const tmdbId = identityAtStart(cases, start);
    const latest = tmdbId === undefined ? undefined : index.latest(tmdbId, start.at);
    if (latest && (latest.caseId !== s.caseId || latest.id !== start.id))
      throw Error("Start must belong to latest eligible edition");
    return tmdbId;
  };
}

export function pair(frozen: Frozen, source: object) {
  verify(frozen);
  const data = z
    .strictObject({ sha256: z.hash("sha256"), outcomes: z.array(outcome) })
    .parse(source);
  if (frozen.sha256 !== data.sha256 || frozen.cases.length !== data.outcomes.length)
    throw Error("Unpaired cases");
  const checkAttribution = attribution(frozen.cases);
  const assigned = new Set<number>();
  const shows = new Set<number>();
  return frozen.cases.map((s, i) => {
    const row = data.outcomes[i];
    if (row?.caseId !== s.caseId) throw Error("Outcomes are out of order");
    const published = publicationTime(s);
    const end = published + windowMs;
    if (row.followedThrough < end) throw Error("Incomplete follow-up");
    const start = row.start;
    if (start) {
      if (start.at <= published || start.at > end || assigned.has(start.id))
        throw Error("Invalid or repeated first start");
      assigned.add(start.id);
      const tmdbId = checkAttribution(s, start);
      if (tmdbId) {
        if (shows.has(tmdbId)) throw Error("Repeated canonical first start");
        shows.add(tmdbId);
      }
    }
    const slots = checkDraws(frozen, i, row.draws);
    return { s, row, slots };
  });
}

export function checkDraws(frozen: Frozen, i: number, draws: Outcome["draws"]) {
  const slots = frozen.slots[i];
  if (!slots) throw Error("Missing shortlist");
  const count = slots.length;
  for (const d of draws) {
    if ("order" in d) {
      const order = d.order;
      if (order.length !== count || order.some((slot) => slot > order.length))
        throw Error("Order does not match slots");
      unique(order, "slot");
    }
  }
  return slots;
}
