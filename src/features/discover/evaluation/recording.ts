import { checkIdentities, checkPublications, pilotEditions, requirePilotCases } from "./pilot-key";
import { requestsFor, type comparisonBallots } from "./inputs";
import { schedule } from "./draw-schedule";
import { z } from "zod";
import { rankingApiVersion } from "../../../integrations/anthropic/client";
import { arm as variant, pilotPlan, type RequestBody } from "./budget";
import { digest, draw, pair, type Frozen } from "./snapshot";

const hash = z.hash("sha256");
const id = z.int().positive();
const runSchema = z
  .strictObject({ id: z.uuid(), schedule: z.literal(schedule), arms: z.array(variant).min(1) })
  .refine((run) => new Set(run.arms).size === run.arms.length);
export type CaptureRun = z.infer<typeof runSchema>;
const planSchema = z.strictObject({
  snapshot: hash,
  run: runSchema.optional(),
  apiVersion: z.literal(rankingApiVersion),
  arm: variant,
  draws: z.int().min(1).max(3),
  requests: z
    .array(z.strictObject({ caseId: id, model: z.string(), effort: z.string(), sha256: hash }))
    .min(1),
});
export const receiptSchema = z.strictObject({ plan: planSchema, result: hash });
const resultSchema = z.strictObject({
  planHash: hash,
  rows: z.array(z.strictObject({ caseId: id, draws: z.array(draw).max(3) })),
});

// Freeze before execution. Hash the complete anonymous request, including the system prompt.
export function recordingPlan(
  input: Frozen,
  arm: string,
  draws: number,
  plans: { request: RequestBody; index: number }[],
  run?: CaptureRun,
) {
  return planSchema.parse({
    snapshot: input.sha256,
    ...(run ? { run } : {}),
    apiVersion: rankingApiVersion,
    arm,
    draws,
    requests: plans.map(({ request, index }) => ({
      caseId: input.cases[index]?.caseId,
      model: request.model,
      effort: request.output_config.effort,
      sha256: digest(request),
    })),
  });
}

// Repeated ballots are valid outside the adaptive pilot. Conflicting identities
// or simultaneous publications would make the later start attribution ambiguous.
export function checkStandardCases(
  input: Frozen,
  ballots: Awaited<ReturnType<typeof comparisonBallots>>,
) {
  checkIdentities(input.cases);
  checkPublications(pilotEditions(input, ballots), input.cases);
}

// A consistent pair of hashes can still omit a ballot or assign it to the wrong case.
export function verifyRecordingPlan(
  input: Frozen,
  ballots: Awaited<ReturnType<typeof comparisonBallots>>,
  plan: z.infer<typeof planSchema>,
  policy = plan.arm,
) {
  const { draws, run } = plan;
  if (run && !run.arms.includes(policy)) throw Error("Missing policy in comparison run");
  // Only the four-way adaptive pilot includes this arm. Standard comparisons
  // can intentionally revisit one ballot with different supporting evidence.
  if (run?.arms.includes("adaptiveMedium")) {
    pilotPlan.parse({ arms: run.arms, draws });
    requirePilotCases(input, ballots);
  } else checkStandardCases(input, ballots);
  const expected = recordingPlan(input, policy, draws, requestsFor(ballots, policy), run);
  if (digest(expected) !== digest(plan)) throw Error("Policy or request mismatch");
  return expected;
}

// Store the receipt independently. These hashes check consistency, not provider authenticity.
export function attachRecording(
  input: Frozen,
  labels: object,
  expected: object,
  recording: object,
) {
  const { plan, result } = receiptSchema.parse(expected);
  const saved = resultSchema.parse(recording);
  if (plan.snapshot !== input.sha256 || saved.planHash !== digest(plan) || result !== digest(saved))
    throw Error("Ranking receipt mismatch");
  const rows = pair(input, labels);
  if (saved.rows.length !== rows.length) throw Error("Missing ranking rows");
  const requests = new Set(plan.requests.map((r) => r.caseId));
  if (requests.size !== plan.requests.length) throw Error("Repeated request");
  const outcomes = rows.map(({ row }, index) => {
    const current = saved.rows[index];
    const count = requests.delete(row.caseId) ? plan.draws : 0;
    if (current?.caseId !== row.caseId || current.draws.length !== count)
      throw Error("Mismatched ranking draws");
    return { ...row, draws: current.draws };
  });
  if (requests.size) throw Error("Unmatched request");
  const joined = { sha256: input.sha256, outcomes };
  pair(input, joined);
  return joined;
}
