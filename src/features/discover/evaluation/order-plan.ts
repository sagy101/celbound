import { rankingApiVersion } from "../../../integrations/anthropic/client";
import { cost, requestFor, generationTimeoutMs } from "./budget";
import { matchedDraws } from "./draw-schedule";
import { orderBallots } from "./order-ballots";
import { digest } from "./snapshot";
import { tradeoffAttempts, type TradeoffPlan } from "./tradeoff-plan";

export const orderCap = 100_000_000;
export const orderAttempts = 72;
// Each position appears twice in each period per block of six cases.
// Pair opposite sequences so each position also leads equally often per arm.
const sequences = [
  [0, 1, 2],
  [2, 1, 0],
  [1, 2, 0],
  [0, 2, 1],
  [2, 0, 1],
  [1, 0, 2],
];

export async function orderPlan() {
  const inputs = await orderBallots();
  const arms = ["deployed", "adaptive"] as const;
  return Array.from(matchedDraws(arms, inputs.length, 1), ({ attempt, ballot, policy }) => {
    const index = Math.floor(ballot / 3);
    const offset = sequences[index % sequences.length]?.[ballot % 3];
    const trial = offset === undefined ? undefined : inputs[index * 3 + offset];
    if (trial?.index !== index) throw Error("Invalid presentation schedule");
    const request = requestFor(trial.ballot, policy);
    const hash = digest({
      attempt,
      policy,
      index,
      map: trial.map,
      request,
      rankingApiVersion,
      generationTimeoutMs,
    });
    return { ...trial, policy, request, hash };
  });
}
export type OrderPlan = Awaited<ReturnType<typeof orderPlan>>;

export type StudyStep = OrderPlan[number] | TradeoffPlan[number];

export function expectedAttempts(plan: readonly StudyStep[]) {
  if (plan.every((step) => "repeat" in step)) return tradeoffAttempts;
  if (plan.some((step) => "repeat" in step)) throw Error("Mixed study schedule");
  return orderAttempts;
}

export function orderReservation(plan: readonly StudyStep[], id: string, limits: number[]) {
  const attempts = expectedAttempts(plan);
  if (plan.length !== attempts || limits.length !== attempts) throw Error("Incomplete schedule");
  const holds = plan.map(({ request, hash }, i) => {
    const input = limits[i];
    if (!input) throw Error("Missing input allowance");
    return { hash, input, maximum: cost(request.model, input, request.max_tokens) };
  });
  const reservedNanoUsd = holds.reduce((n, r) => n + r.maximum, 0);
  if (reservedNanoUsd > orderCap) throw Error("Order study exceeds the cost cap");
  return { hash: digest({ id, holds }), attempts, reservedNanoUsd };
}
