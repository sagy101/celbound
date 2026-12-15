import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { digest } from "./snapshot";
import { observedOutcomes } from "./trial-outcomes";
import { verifiedTrial } from "./trial";
import { verifyAssignment } from "./trial-assignment";
import {
  checkEdition,
  checkOutcome,
  checkViewWindow,
  finalViewWindowMs,
  qualified,
  trialEdition,
  trialInput,
} from "./trial-input";

const day = 86_400_000;
const outcome = trialInput.shape.outcomes.element;
const checkpoint = z.strictObject({
  calendarHash: z.string(),
  editions: z.array(trialEdition.pick({ served: true, fallback: true, views: true })),
  outcomes: trialInput.shape.outcomes,
});

// The custodian supplies one uninterrupted interval per independently observed
// result. Bind the original exposure and delivery, even if a later alias appears.
export interface ObservationWindow {
  from: number;
  through: number;
}

export function observationDigest(calendarHash: string, firstEdition: object, result: object) {
  const { views, ...edition } = trialEdition.parse(firstEdition);
  const update = outcome.parse(result);
  const view = views.find((v) => v.tmdbId === update.tmdbId);
  if (!view) throw Error("Missing view");
  return digest({ calendarHash, edition, view, update });
}

// Synthetic only. Observation evidence stays outside recorder checkpoints.
export function rehearse(
  calendar: object,
  schedule: object,
  frozenAt: number,
  coverage: ReadonlyMap<string, ObservationWindow>,
) {
  const bound = verifyAssignment(calendar, schedule);
  const slots = bound.pairs.flat();
  const first = slots[0],
    last = slots.at(-1);
  let clock = trialInput.shape.asOf.parse(frozenAt);
  if (!first || !last || clock >= first.publishedAt) throw Error("Freeze before publication");
  // Give the last fictional edition one day to collect views and every
  // eligible title its full 30 days. No activity can extend that deadline.
  const closes = last.publishedAt + finalViewWindowMs;
  const expires = trialInput.shape.asOf.parse(closes + 30 * day);
  let saved: string | null = null;
  let active: z.infer<typeof checkpoint> | null = {
    calendarHash: bound.calendarHash,
    editions: [],
    outcomes: [],
  };

  function observation(data: z.infer<typeof checkpoint>, update: z.infer<typeof outcome>) {
    const index = data.editions.findIndex((e) => e.views.some((v) => v.tmdbId === update.tmdbId));
    const edition = data.editions[index];
    const seen = edition?.views.find((v) => v.tmdbId === update.tmdbId);
    if (!seen) throw Error("Missing view");
    const key = observationDigest(bound.calendarHash, { ...slots[index], ...edition }, update);
    const span = coverage.get(key);
    const confirmed =
      span !== undefined &&
      Number.isSafeInteger(span.from) &&
      span.from >= 0 &&
      span.from <= seen.at &&
      Number.isSafeInteger(span.through) &&
      span.through >= update.followedThrough &&
      span.through <= clock;
    return { seen, confirmed };
  }

  function verified(data: z.infer<typeof checkpoint>) {
    if (data.outcomes.some((row) => !observation(data, row).confirmed))
      throw Error("Missing observation coverage");
    return data;
  }

  function withdraw() {
    active = null;
    saved = null;
  }
  function advance(now: number) {
    trialInput.shape.asOf.parse(now);
    if (now < clock) throw Error("Trial clock went backwards");
    clock = now;
    if (now >= expires) withdraw();
    // Reject policy or slate changes before accepting evidence. Checking only
    // at report time misses a substitution reversed before the final score.
    if (active || saved) verifyAssignment(calendar, bound);
  }
  function read(now: number) {
    advance(now);
    if (!active) throw Error("No active trial");
    return active;
  }
  function pause(now: number) {
    const data = read(now);
    saved = digest(data);
    active = null;
    return data;
  }
  function resume(now: number, backup: object) {
    advance(now);
    const data = checkpoint.parse(backup);
    if (!saved || saved !== digest(data)) throw Error("No matching checkpoint");
    active = verified(data);
    saved = null;
  }

  // Record one sealed slate per scheduled edition, including empty slates.
  // At most six qualified first views and one follow-up per distinct title.
  function record(now: number, input: object) {
    const data = read(now);
    const index = data.editions.length;
    const edition = trialEdition.parse(input);
    const { served, fallback, views, ...slot } = edition;
    if (!isDeepStrictEqual(slots[index], slot)) throw Error("Unexpected edition");
    checkEdition(edition, now);
    checkViewWindow(edition, slots[index + 1]);
    if (
      new Set(views.map((v) => v.tmdbId)).size !== views.length ||
      views.some((v) => !qualified(v, slot.publishedAt, now))
    )
      throw Error("Invalid slate");
    // Reject conflicts before sealing an edition. Otherwise a later
    // verification could fail on the latest recoverable copy.
    const aliases = new Map<number, number>();
    for (const { id, tmdbId } of data.editions.flatMap((e) => e.views).concat(views)) {
      if (aliases.has(id) && aliases.get(id) !== tmdbId) throw Error("Conflicting alias");
      aliases.set(id, tmdbId);
    }
    data.editions.push({ served, fallback, views });
  }

  function follow(now: number, input: object) {
    const data = read(now);
    const update = outcome.parse(input);
    const { seen, confirmed } = observation(data, update);
    checkOutcome(update, seen.at, now);
    const previous = data.outcomes.find((o) => o.tmdbId === update.tmdbId);
    if (
      update.followedThrough > seen.at + 30 * day ||
      (previous && previous.followedThrough >= update.followedThrough)
    )
      throw Error("Stale or out-of-window follow-up");
    if (!confirmed) return false;
    if (previous) Object.assign(previous, update);
    else data.outcomes.push(update);
    return true;
  }

  // Weekly readout during collection. Sealed editions are chronological and
  // their view windows cannot overlap. Never disclose the next assignment.
  function progress(now: number) {
    const { editions, outcomes } = verified(read(now));
    const firsts = new Map<number, { at: number }>();
    for (const { views } of editions) {
      for (const view of views) if (!firsts.has(view.tmdbId)) firsts.set(view.tmdbId, view);
    }
    const results = new Map(outcomes.map((o) => [o.tmdbId, o]));
    const { starts14, continuation30 } = observedOutcomes(
      Array.from(firsts, ([id, first]) => ({ first, outcome: results.get(id) })),
    );
    return {
      source: bound.source,
      editions: { recorded: editions.length, scheduled: slots.length },
      titles: firsts.size,
      starts14,
      continuation30,
    };
  }

  function report(now: number) {
    const data = verified(read(now));
    if (data.editions.length !== slots.length) throw Error("Incomplete trial");
    const pairs = bound.pairs.map((pair, i) =>
      pair.map((slot, j) => ({ ...slot, ...data.editions[i * 2 + j] })),
    );
    return verifiedTrial(
      { version: 1, source: "synthetic", asOf: now, pairs, outcomes: data.outcomes },
      calendar,
      bound,
    );
  }

  return { record, follow, pause, resume, progress, report, withdraw };
}
