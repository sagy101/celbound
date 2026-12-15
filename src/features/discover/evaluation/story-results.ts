import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  maximumPreflightInput,
  measurementBounds,
  minimumPreflightInput,
} from "./measurement-bounds";
import { cost } from "./budget";
import { digest } from "./snapshot";
import { storyPlan, draws, contrastCount } from "./story-plan";

const order = z.union([
  z.tuple([z.literal(1), z.literal(2)]),
  z.tuple([z.literal(2), z.literal(1)]),
]);
const votes = z
  .array(
    z.union([
      z.strictObject({ order }),
      z.strictObject({ failure: z.enum(["timeout", "invalid", "transport"]) }),
    ]),
  )
  .length(draws);
const row = z.strictObject({ forward: votes, reverse: votes });
type Vote = z.infer<typeof votes>[number];

function control() {
  return { consistent: 0, ties: 0, secondSlot: 0, invalid: 0 };
}
function score(a: Vote, b: Vote) {
  if ("failure" in a || "failure" in b) return "invalid";
  if (a.order[0] === b.order[0]) return a.order[0] === 1 ? "ties" : "secondSlot";
  return a.order[0] === 1 ? "left" : "right";
}

// Pair the same repetition across opposite profiles. A directional hit alone
// could be a fixed preference for one story, regardless of the viewer.
type Choice = ReturnType<typeof score>;
function reversals(choices: { left: Choice[]; right: Choice[] }) {
  const counts = { bothCorrect: 0, bothWrong: 0, unchanged: 0, inconclusive: 0 };
  for (const [i, a] of choices.left.entries()) {
    const b = choices.right[i];
    if ((a !== "left" && a !== "right") || (b !== "left" && b !== "right")) counts.inconclusive++;
    else if (a === b) counts.unchanged++;
    else if (a === "left") counts.bothCorrect++;
    else counts.bothWrong++;
  }
  return counts;
}

type Plan = ReturnType<typeof storyPlan>;

function parseVotes({ cases }: Plan, data: object) {
  return z
    .array(row)
    .length(cases.length * contrastCount)
    .parse(data);
}

export function storyResults(plan: Plan, data: object) {
  return summarize(plan, parseVotes(plan, data));
}

function summarize({ cases, run }: Plan, recording: ReturnType<typeof parseVotes>) {
  const failures = { timeout: 0, invalid: 0, transport: 0 };
  const cells = cases.map(({ variant, rows }, index) => {
    const directional = { hits: 0, misses: 0, ties: 0, secondSlot: 0, invalid: 0 };
    const noEvidence = control();
    const controls = { mixed: control(), sparse: control(), unrelated: control() };
    const profiles = {
      pace: { left: new Array<Choice>(), right: new Array<Choice>() },
      cast: { left: new Array<Choice>(), right: new Array<Choice>() },
    };
    rows.forEach(({ preferred, control, axis }, i) => {
      const recorded = recording[index * contrastCount + i];
      if (!recorded) throw Error("Missing story contrast");
      recorded.forward.forEach((a, d) => {
        const b = recorded.reverse[d];
        if (!b) throw Error("Missing reverse vote");
        for (const vote of [a, b]) if ("failure" in vote) failures[vote.failure]++;
        const result = score(a, b);
        const stable = result === "left" || result === "right";
        if (preferred && axis) {
          profiles[axis][preferred].push(result);
          directional[stable ? (result === preferred ? "hits" : "misses") : result]++;
        } else if (control) {
          const key = stable ? "consistent" : result;
          controls[control][key]++;
          noEvidence[key]++;
        } else throw Error("Unclassified story contrast");
      });
    });
    return {
      ...variant,
      directional,
      noEvidence,
      controls,
      reversals: { pace: reversals(profiles.pace), cast: reversals(profiles.cast) },
    };
  });
  return {
    ...run,
    result: digest(recording),
    invalid: failures.invalid,
    timeouts: failures.timeout,
    transport: failures.transport,
    cells,
  };
}

const count = z.int().nonnegative();
const measurements = z.object({
  started: z.int().positive(),
  elapsedMs: count,
  p50Ms: count,
  p95Ms: count,
  inputTokens: count,
  outputTokens: count,
  uncertain: count,
  truncated: count,
  reservedNanoUsd: z.int().positive().max(100_000_000),
  chargedNanoUsd: count,
});

// Repetitions share a price. Allocate the variable cost once per request,
// filling the least or most uncertain requests first, up to the input ceiling.
function retainedBound(counts: number[], extra: number, capacity: number) {
  let total = 0;
  for (const uncertain of counts) {
    const amount = Math.min(extra, capacity);
    total += amount * uncertain;
    extra -= amount;
  }
  return total;
}

function checkRepeatedCharges(
  recording: ReturnType<typeof parseVotes>,
  report: ReturnType<typeof summarize>,
  usage: z.infer<typeof measurements>,
  minimumHold: number,
) {
  const uncertainInvalid = usage.uncertain - report.timeouts - report.transport;
  const knownInvalid = report.invalid - uncertainInvalid;
  const least: number[] = [];
  const most: number[] = [];
  let wholeGroupsOnly = true;
  for (const { forward, reverse } of recording) {
    for (const group of [forward, reverse]) {
      const failures = group.filter((vote) => "failure" in vote);
      const required = failures.filter((f) => f.failure !== "invalid").length;
      // Invalid answers can carry a bill. Use only what the totals establish.
      const low = Math.max(required, failures.length - knownInvalid);
      const high = Math.min(failures.length, required + uncertainInvalid);
      least.push(low);
      most.push(high);
      if (low < draws && high > 0) wholeGroupsOnly = false;
    }
  }
  const known = cost(report.model, usage.inputTokens, usage.outputTokens);
  const retained = usage.chargedNanoUsd - known;
  // Every draw has the same mandatory minimum. Only the amount above it
  // can vary between requests. Whole groups also retain whole token multiples.
  const extra = (usage.reservedNanoUsd - minimumHold * report.attempts) / draws;
  const capacity = cost(report.model, maximumPreflightInput - minimumPreflightInput, 0);
  const extraRetained = retained - minimumHold * usage.uncertain;
  least.sort((a, b) => a - b);
  most.sort((a, b) => b - a);
  if (
    extraRetained < retainedBound(least, extra, capacity) ||
    extraRetained > retainedBound(most, extra, capacity) ||
    (wholeGroupsOnly && retained % cost(report.model, draws, 0) !== 0)
  )
    throw Error("Inconsistent repeated story charges");
}

// The votes reproduce the scores. Timing and usage are aggregate consistency checks only.
export function verifyStories(ledger: object, data: object, summary: object) {
  const plan = storyPlan();
  const recording = parseVotes(plan, data);
  const expected = summarize(plan, recording);
  const usage = measurements.parse(summary);
  const { attempts, fingerprint, model, invalid, timeouts, transport } = expected;
  const { reservedNanoUsd, chargedNanoUsd } = usage;
  const { minimum, maximum, minimumMs } = measurementBounds(
    {
      ...usage,
      attempts,
      model,
      invalid,
      timeouts,
      transport,
      valid: attempts - invalid - timeouts - transport,
    },
    plan.limit,
    draws,
  );
  if (
    !isDeepStrictEqual(ledger, { hash: fingerprint, attempts, reservedNanoUsd }) ||
    !isDeepStrictEqual(summary, { ...expected, ...usage }) ||
    minimumMs > usage.elapsedMs + 1 ||
    chargedNanoUsd > reservedNanoUsd ||
    reservedNanoUsd < minimum ||
    reservedNanoUsd > maximum ||
    reservedNanoUsd % cost(model, draws, 0) !== 0
  )
    throw Error("Inconsistent story evidence");
  checkRepeatedCharges(recording, expected, usage, cost(model, minimumPreflightInput, plan.limit));
  return { ...expected, study: "story-replay", apiCalls: 0, costUsd: 0 };
}
