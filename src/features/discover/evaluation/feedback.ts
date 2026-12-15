import { localList, metrics } from "./replay";
import {
  activeSignal,
  pair,
  prepare,
  publicationTime,
  publishable,
  type Frozen,
  type Snapshot,
} from "./snapshot";

type Signal = Snapshot["events"][number];
const omissions = ["all", "manual", "vote", "dismiss", "add", "finished", "early_drop"] as const;
type Omission = (typeof omissions)[number];

// Every classified action also belongs to the full manual comparison.
function matches(event: Signal, withheld: Omission) {
  return withheld === "all" || event.source === withheld || event.manualKind === withheld;
}

async function score(s: Snapshot, target: number) {
  const prepared = prepare(s);
  const ids = await localList(s, prepared);
  return {
    shortlisted: prepared.slots.includes(target),
    rank: ids.indexOf(target) + 1,
  };
}

async function evaluate(s: Snapshot, target: number | undefined) {
  // A cleared observation is retained for replay but supplies no preference.
  const signals = s.events.filter(activeSignal);
  const scored =
    target !== undefined && publishable(s).some((c) => c.id === target)
      ? { target, updated: await score(s, target) }
      : null;
  return { s, signals, scored, noStart: target === undefined };
}

type Case = Awaited<ReturnType<typeof evaluate>>;

async function compare(cases: Case[], withheld: Omission) {
  const matching = cases.filter(({ signals }) => signals.some((e) => matches(e, withheld)));
  const pairs = [];
  for (const { s, scored } of matching) {
    if (!scored) continue;
    const { target, updated } = scored;
    // Keep eligibility, undated context and all other dated signals identical.
    const events = s.events.filter((e) => !matches(e, withheld));
    const without = await score({ ...s, events }, target);
    pairs.push({ updated, without });
  }
  return {
    withheld,
    snapshotsWithSignal: matching.length,
    evidence: !matching.length
      ? "no dated signal"
      : !pairs.length
        ? "no publishable start"
        : "paired",
    ...effects(pairs),
  };
}

type Score = Awaited<ReturnType<typeof score>>;
function effects(pairs: { updated: Score; without: Score }[]) {
  const updated = metrics(pairs.map((p) => [p.updated.rank]));
  const without = metrics(pairs.map((p) => [p.without.rank]));
  // A miss is rank zero in replay. Treat it as worse than the sixth slot.
  const moves = pairs.map((p) => (p.without.rank || 7) - (p.updated.rank || 7));
  return {
    updated,
    without,
    updatedShortlisted: pairs.filter((p) => p.updated.shortlisted).length,
    withoutShortlisted: pairs.filter((p) => p.without.shortlisted).length,
    wins: moves.filter((d) => d > 0).length,
    ties: moves.filter((d) => d === 0).length,
    losses: moves.filter((d) => d < 0).length,
    deltaMRR: updated.mrr === null || without.mrr === null ? null : updated.mrr - without.mrr,
    deltaHitRate:
      updated.hits === null || without.hits === null ? null : updated.hits - without.hits,
  };
}

function startingProfile(cases: Case[]) {
  const first = cases.reduce((a, b) => (publicationTime(b.s) < publicationTime(a.s) ? b : a));
  const baselineTime = publicationTime(first.s);
  const tied = cases.filter(({ s }) => publicationTime(s) === baselineTime);
  const weights = prepare(first.s).weights;
  // A cleared trait and an absent trait both contribute zero to local ranking.
  const conflict = tied.some(({ s }) => {
    if (s === first.s) return false;
    const other = prepare(s).weights;
    return Object.keys({ ...weights, ...other }).some(
      (key) => (weights[key] ?? 0) !== (other[key] ?? 0),
    );
  });
  return { baselineTime, baselineSnapshots: tied.length, weights: conflict ? null : weights };
}

async function fixedProfile(cases: Case[]) {
  const { baselineTime, baselineSnapshots, weights } = startingProfile(cases);
  const later = cases.filter(({ s }) => s.cutoff > baselineTime);
  const overlappingSnapshots = cases.length - later.length - baselineSnapshots;
  const publishableStarts = later.filter((c) => c.scored).length;
  const pairs = [];
  for (const { s, scored } of later) {
    if (!weights || !scored) continue;
    // Reuse the full initial weights without further decay. Only the profile changes.
    const without = await score({ ...s, events: [], context: weights }, scored.target);
    pairs.push({ updated: scored.updated, without });
  }
  const noStart = later.filter((c) => c.noStart).length;
  const { without: fixed, withoutShortlisted: fixedShortlisted, ...comparison } = effects(pairs);
  return {
    scope:
      "Updated minus the first published profile at the earliest time, including its undated context. Compare only later publishable starts on each edition’s own catalog, flags and exclusions.",
    coverage: {
      baselineSnapshots,
      overlappingSnapshots,
      laterSnapshots: later.length,
      noStart,
      unpublishableStart: later.length - noStart - publishableStarts,
      publishableStarts,
    },
    evidence: !weights
      ? "ambiguous starting profile"
      : !later.length
        ? "no later snapshots"
        : !pairs.length
          ? "no publishable start"
          : "paired",
    fixed,
    fixedShortlisted,
    ...comparison,
  };
}

export async function feedback(frozen: Frozen, outcomes: object) {
  const rows = pair(frozen, outcomes);
  const cases = await Promise.all(rows.map(({ s, row }) => evaluate(s, row.start?.id)));
  const noStart = rows.filter(({ row }) => !row.start).length;
  const publishableStarts = cases.filter((c) => c.scored).length;
  return {
    version: 1,
    source: "local",
    study: "feedback",
    apiCalls: 0,
    costUsd: 0,
    verdict: "inconclusive",
    scope:
      "Compare publishable starts with and without each dated signal or all dated feedback. Finishes and early drops require explicit labels and also count as manual feedback. Undated context stays fixed.",
    limits:
      "Offline 14-day prediction only. Exposure, continuation, satisfaction and causal effects are unmeasured.",
    coverage: {
      snapshots: rows.length,
      noStart,
      unpublishableStart: rows.length - noStart - publishableStarts,
      publishableStarts,
      withoutDatedFeedback: cases.filter((c) => !c.signals.length).length,
    },
    fixedProfile: await fixedProfile(cases),
    comparisons: await Promise.all(omissions.map((withheld) => compare(cases, withheld))),
  };
}
