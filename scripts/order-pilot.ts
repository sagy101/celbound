import { randomUUID } from "node:crypto";
import { preflight, reserve } from "../src/features/discover/evaluation/budget";
import { execute } from "../src/features/discover/evaluation/compare";
import {
  orderCap,
  orderPlan,
  orderReservation,
  type StudyStep,
} from "../src/features/discover/evaluation/order-plan";
import {
  checkOrderRecording,
  type OrderRecording,
} from "../src/features/discover/evaluation/order-recording";
import { tradeoffPlan } from "../src/features/discover/evaluation/tradeoff-plan";
import { pilotRun, type StudyHold } from "./paid-run";

export async function runOrderPilot(
  args: string[],
  credential: string | undefined,
  send: typeof fetch,
  hold: StudyHold,
) {
  const { command, out, provider, measurements, reservation, checkpoint, complete } = pilotRun(
    args,
    ["--order-pilot", "--tradeoff-pilot"],
    credential,
    send,
  );
  const plan: StudyStep[] =
    command === "--tradeoff-pilot" ? await tradeoffPlan() : await orderPlan();
  const recording: OrderRecording = { id: randomUUID(), attempts: [] };
  const held = [];
  for (const { request } of plan) held.push(await preflight(request, provider));
  const { hash, attempts, reservedNanoUsd } = orderReservation(
    plan,
    recording.id,
    held.map((h) => h.input),
  );
  reserve(reservation, hash, reservedNanoUsd, attempts, orderCap);
  hold(out, reservedNanoUsd);
  for (const [i, step] of plan.entries()) {
    const allowance = held[i];
    if (!allowance) throw Error("Missing preflight");
    const result = await execute(provider, allowance, step.map.length);
    const sample = measurements[i];
    if (!sample || measurements.length !== i + 1) throw Error("Missing generation timing");
    const row = {
      hash: step.hash,
      limit: allowance.input,
      ms: sample.ms,
      truncated: sample.truncated,
      ...result,
    };
    checkpoint(row);
    recording.attempts.push(row);
  }
  const { summary, saved } = checkOrderRecording(plan, recording);
  complete(saved, summary);
  return summary;
}
