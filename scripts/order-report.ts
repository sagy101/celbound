import { monthlyCost } from "../src/features/discover/evaluation/cost-report";
import { isDeepStrictEqual } from "node:util";
import { tradeoffResults } from "../src/features/discover/evaluation/tradeoff-results";
import { tradeoffPlan } from "../src/features/discover/evaluation/tradeoff-plan";
import { type StudyStep, orderPlan } from "../src/features/discover/evaluation/order-plan";
import {
  checkOrderRecording,
  type OrderCalls,
  type TradeoffCalls,
} from "../src/features/discover/evaluation/order-recording";
import { orderResults } from "../src/features/discover/evaluation/order-results";
import { orderStability } from "../src/features/discover/evaluation/order-stability";
import { readPilotRun } from "./evaluation-run";

function verifiedRun<T extends StudyStep>(directory: string, expected: string, plan: readonly T[]) {
  const evidence = readPilotRun(directory, "order");
  const { summary, reservation, calls } = checkOrderRecording(plan, evidence.recording);
  if (
    summary.result !== expected ||
    !isDeepStrictEqual(summary, evidence.summary) ||
    !isDeepStrictEqual(reservation, evidence.reservation)
  )
    throw Error("Order study receipt mismatch");
  return { summary, calls };
}

export async function verifyOrderStability(directory: string, expected: string) {
  const { calls } = verifiedRun(directory, expected, await orderPlan());
  return orderStability(calls);
}

function costSummary(calls: OrderCalls | TradeoffCalls) {
  return (["deployed", "adaptive"] as const).map((arm) => {
    const draws = calls.filter((c) => c.policy === arm);
    const times = draws.map((d) => d.ms).sort((a, b) => a - b);
    const chargedNanoUsd = draws.reduce((n, d) => n + d.charged, 0);
    return {
      arm,
      attempts: draws.length,
      valid: draws.filter((d) => "order" in d.draw).length,
      truncated: draws.filter((d) => d.truncated).length,
      chargedNanoUsd,
      ...monthlyCost(chargedNanoUsd, draws.length),
      p50Ms: times[Math.ceil(times.length * 0.5) - 1],
      p95Ms: times[Math.ceil(times.length * 0.95) - 1],
    };
  });
}

export async function verifyOrderPilot(directory: string, expected: string) {
  const { summary, calls } = verifiedRun(directory, expected, await orderPlan());
  return { ...(await orderResults(calls)), summary, costs: costSummary(calls) };
}

export async function verifyTradeoffPilot(directory: string, expected: string) {
  const { summary, calls } = verifiedRun(directory, expected, await tradeoffPlan());
  return { ...(await tradeoffResults(calls)), summary, costs: costSummary(calls) };
}
