import { comparisonBallots } from "./inputs";
import { feedback } from "./feedback";
import { uncertainty } from "./paired-interval";
import { replayWithEvidence } from "./replay";
import { attachRecording, receiptSchema, verifyRecordingPlan } from "./recording";
import { digest, readFrozen, type Frozen } from "./snapshot";

type Replay = Awaited<ReturnType<typeof replayWithEvidence>>["scores"];

function retrieval(scores: Replay) {
  const coverage = {
    snapshots: scores.cases.length,
    noStart: 0,
    missingCatalog: 0,
    missingMapping: 0,
    excluded: 0,
    sequel: 0,
    stale: 0,
    outsideShortlist: 0,
    shortlisted: 0,
  };
  for (const c of scores.cases) coverage[c.retrieval]++;
  return coverage;
}

function summarizeOrders(scores: Replay, varyingSnapshots: number) {
  const orders = {
    draws: scores.draws,
    valid: 0,
    used: scores.used,
    uncredited: scores.uncredited,
    casesWithUsedOrders: 0,
    repeatedSnapshots: 0,
    varyingSnapshots,
    alwaysUnchanged: 0,
    shownWithUsedOrders: 0,
    sharedWithLocal: 0,
    unchanged: 0,
    fallbacks: scores.fallbacks,
    timeout: 0,
    transport: 0,
    invalid: 0,
    budget: 0,
    shorter: 0,
  };
  for (const c of scores.cases) {
    const used = c.draws.filter((d) => d.used);
    if (used.length) {
      orders.casesWithUsedOrders++;
      if (used.length >= 2) orders.repeatedSnapshots++;
      if (used.every((d) => d.unchanged)) orders.alwaysUnchanged++;
    }
    for (const d of used) {
      orders.shownWithUsedOrders += d.shown;
      orders.sharedWithLocal += d.overlap;
    }
    for (const d of c.draws) {
      if (d.unchanged) orders.unchanged++;
      if (d.failure) orders[d.failure]++;
      else orders.valid++;
      if (d.ranking === "shorter") orders.shorter++;
    }
  }
  return orders;
}

// Publish only aggregate counts, metrics and checksums.
export function report(input: Frozen, outcomes: object) {
  return aggregate(input, outcomes, null);
}

export async function recordedReport(
  manifest: Frozen,
  labels: object,
  expected: object,
  saved: object,
) {
  const input = readFrozen(JSON.stringify(manifest));
  const receipt = receiptSchema.parse(expected);
  const outcomes = attachRecording(input, labels, receipt, saved);
  verifyRecordingPlan(input, await comparisonBallots(input), receipt.plan);
  return aggregate(input, outcomes, { arm: receipt.plan.arm, receipt: digest(receipt) });
}

async function aggregate(
  manifest: Frozen,
  outcomes: object,
  recording: { arm: string; receipt: string } | null,
) {
  // Membership overlap misses changes in order. Keep one private reference list per snapshot.
  const firstOrder = new Map<number, string>();
  const varying = new Set<number>();
  const { scores, input, labels } = await replayWithEvidence(manifest, outcomes, (caseId, ids) => {
    const order = ids.join(",");
    const first = firstOrder.get(caseId);
    if (first === undefined) firstOrder.set(caseId, order);
    else if (first !== order) varying.add(caseId);
  });
  const signals = await feedback(input, labels);
  return {
    version: 1,
    source: "offline replay",
    recording,
    verdict: "inconclusive",
    limits:
      "Recorded model cost and latency are unavailable. Model identity, random assignment, continuation and causal effects remain unverified.",
    sha256: scores.sha256,
    outcomesHash: scores.outcomesHash,
    apiCalls: scores.apiCalls,
    costUsd: scores.costUsd,
    coverage: retrieval(scores),
    orders: summarizeOrders(scores, varying.size),
    popularity: scores.popularity,
    control: scores.control,
    personalized: scores.personalized,
    smallPools: scores.smallPools,
    pairedLocal: scores.pairedLocal,
    replayed: scores.replayed,
    usedOrders: scores.usedOrders,
    paired: scores.paired,
    uncertainty: uncertainty(input, scores.cases),
    feedback: signals.comparisons,
    fixedProfile: signals.fixedProfile,
  };
}
