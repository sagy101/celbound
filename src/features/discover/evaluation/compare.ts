import { requirePilotCases } from "./pilot-key";
import { randomUUID } from "node:crypto";
import { matchedDraws, schedule } from "./draw-schedule";
import { attachRecording, checkStandardCases, recordingPlan, type CaptureRun } from "./recording";
import { z } from "zod";
import {
  rankingApiVersion,
  decodeRanking,
  rankingMessage,
  plainRankingMessage,
  RankingError,
} from "../../../integrations/anthropic/client";
import {
  comparisonAttemptLimit,
  generationTimeoutMs,
  options,
  preflight,
  reconcile,
  reserve,
  type Reservation,
  type Provider,
} from "./budget";
import { digest, pair, readFrozen, type Frozen, type Outcome } from "./snapshot";
import { replay } from "./replay";
import { comparisonBallots, requestsFor } from "./inputs";

type Draw = Outcome["draws"][number];

export async function execute(provider: Provider, reservation: Reservation, slots: number) {
  const uncertain = (failure: "timeout" | "invalid" | "transport") => ({
    draw: { failure },
    charged: reservation.maximum,
    input: 0,
    output: 0,
    uncertain: true,
  });
  let reply: object;
  try {
    reply = await provider.generate(
      structuredClone(reservation.request),
      AbortSignal.timeout(generationTimeoutMs),
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") return uncertain("timeout");
    if (error instanceof TypeError) return uncertain("transport");
    throw error;
  }
  const bill = reconcile(reservation, reply);
  if (!bill) return uncertain("invalid");
  let draw: Draw;
  try {
    const schema =
      reservation.request.thinking.type === "adaptive" ? rankingMessage : plainRankingMessage;
    const { content } = schema.parse(reply);
    draw = { order: decodeRanking(content[0].text, slots) };
  } catch (error) {
    if (!(
      error instanceof z.ZodError ||
      error instanceof SyntaxError ||
      error instanceof RankingError
    ))
      throw error;
    draw = { failure: "invalid" };
  }
  return { draw, ...bill, uncertain: false };
}

// An explicit injected transport isolates the production key, request cache and billing window.
// Only the normal anonymized ballot may cross this boundary. Outcomes stay local.
export async function compare(
  frozen: Frozen,
  labels: object,
  settings: object,
  ledger: string,
  provider: Provider,
) {
  const initial = { sha256: frozen.sha256, outcomes: pair(frozen, labels).map(({ row }) => row) };
  const session = await capture(frozen, settings, ledger, provider);
  const variants = [];
  for (const result of session.variants) {
    const outcomes = attachRecording(frozen, initial, result.receipt, result.recorded);
    variants.push({ ...result, metrics: await replay(frozen, outcomes) });
  }
  return { accounting: session.accounting, variants };
}

// Capture only the frozen ballot. Manual starts may be collected separately after follow-up.
export async function capture(
  inputFile: Frozen,
  settings: object,
  ledger: string,
  provider: Provider,
) {
  const config = options.parse(settings);
  const frozen = readFrozen(JSON.stringify(inputFile));
  const ballots = await comparisonBallots(frozen);
  const attempts = ballots.length * config.arms.length * config.draws;
  if ("mode" in config) requirePilotCases(frozen, ballots);
  else checkStandardCases(frozen, ballots);
  if (!attempts || attempts > comparisonAttemptLimit)
    throw Error(
      "Comparison requires between 1 and " + String(comparisonAttemptLimit) + " attempts",
    );
  const trials = [];
  const run: CaptureRun = { id: randomUUID(), schedule, arms: [...config.arms] };
  for (const arm of config.arms) {
    const plans = [];
    let changedBallots = 0;
    const requests = requestsFor(ballots, arm);
    for (const { request, changed, index, slots } of requests) {
      if (changed) changedBallots++;
      const held = await preflight(request, provider);
      plans.push({ held, index, slots });
    }
    const fingerprint = digest({
      snapshot: frozen.sha256,
      schedule,
      apiVersion: rankingApiVersion,
      arm,
      plans,
      draws: config.draws,
    });
    trials.push({
      arm,
      fingerprint,
      plans,
      changedBallots,
      plan: recordingPlan(frozen, arm, config.draws, requests, run),
    });
  }
  const reservedNanoUsd = trials
    .flatMap((t) => t.plans)
    .reduce((sum, p) => sum + p.held.maximum * config.draws, 0);
  reserve(
    ledger,
    digest(trials.map((t) => t.fingerprint)),
    reservedNanoUsd,
    attempts,
    config.capNanoUsd,
  );
  provider.reserveBudget?.(reservedNanoUsd);
  const accounting = {
    attempts,
    reservedNanoUsd,
    chargedNanoUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    uncertain: 0,
  };
  const runs = trials.map((trial) => ({
    ...trial,
    chargedNanoUsd: 0,
    attemptIndices: new Array<number>(),
    rows: frozen.cases.map(({ caseId }): Pick<Outcome, "caseId" | "draws"> => ({
      caseId,
      draws: [],
    })),
  }));
  for (const { policy, ballot, attempt } of matchedDraws(runs, ballots.length, config.draws)) {
    const plan = policy.plans[ballot];
    const row = plan && policy.rows[plan.index];
    if (!plan || !row) throw Error("Missing comparison case");
    const result = await execute(provider, plan.held, plan.slots);
    policy.attemptIndices.push(attempt);
    policy.chargedNanoUsd += result.charged;
    accounting.chargedNanoUsd += result.charged;
    accounting.inputTokens += result.input;
    accounting.outputTokens += result.output;
    accounting.uncertain += Number(result.uncertain);
    row.draws.push(result.draw);
  }
  const variants = runs.map(
    ({ arm, fingerprint, changedBallots, plan, chargedNanoUsd, rows, attemptIndices }) => {
      const recorded = { planHash: digest(plan), rows };
      const receipt = { plan, result: digest(recorded) };
      return {
        arm,
        fingerprint,
        chargedNanoUsd,
        recorded,
        receipt,
        changedBallots,
        attemptIndices,
      };
    },
  );
  return { accounting, variants, schedule };
}
