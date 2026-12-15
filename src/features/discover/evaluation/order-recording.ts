import { z } from "zod";
import { cost, paddedInput } from "./budget";
import { restoreOrder } from "./order-ballots";
import {
  expectedAttempts,
  orderAttempts,
  orderReservation,
  type OrderPlan,
  type StudyStep,
} from "./order-plan";
import { tradeoffAttempts, type TradeoffPlan } from "./tradeoff-plan";
import { digest, draw } from "./snapshot";

const count = z.int().nonnegative();
const attempt = z.strictObject({
  hash: z.hash("sha256"),
  limit: paddedInput,
  ms: count,
  truncated: z.boolean(),
  draw,
  input: count,
  output: count,
  charged: count,
  uncertain: z.boolean(),
});
export const orderRecording = z.strictObject({
  id: z.uuid(),
  attempts: z.array(attempt).length(orderAttempts),
});
export const tradeoffRecording = orderRecording.extend({
  attempts: z.array(attempt).length(tradeoffAttempts),
});
export type OrderRecording = z.infer<typeof orderRecording>;

export function checkOrderRecording<T extends StudyStep>(plan: readonly T[], data: object) {
  const schema = expectedAttempts(plan) === tradeoffAttempts ? tradeoffRecording : orderRecording;
  const saved = schema.parse(data);
  const reservation = orderReservation(
    plan,
    saved.id,
    saved.attempts.map((a) => a.limit),
  );
  let chargedNanoUsd = 0,
    inputTokens = 0,
    outputTokens = 0,
    uncertain = 0;
  const calls = saved.attempts.map((row, i) => {
    const step = plan[i];
    if (step?.hash !== row.hash) throw Error("Wrong order study request");
    const { request } = step;
    const { input, output, charged, limit } = row;
    const failure = "failure" in row.draw ? row.draw.failure : null;
    if (failure === "budget" || (row.truncated && failure !== "invalid"))
      throw Error("Invalid draw status");
    if (row.uncertain) {
      if (!failure || input || output || charged !== cost(request.model, limit, request.max_tokens))
        throw Error("Missing conservative charge");
      uncertain++;
    } else if (
      failure === "timeout" ||
      failure === "transport" ||
      !input ||
      input > limit ||
      output > request.max_tokens ||
      (!output && !failure) ||
      charged !== cost(request.model, input, output)
    )
      throw Error("Invalid order study charge");
    chargedNanoUsd += charged;
    inputTokens += input;
    outputTokens += output;
    const restored =
      "order" in row.draw ? { order: restoreOrder(step.map, row.draw.order) } : row.draw;
    return { ...step, draw: restored, ms: row.ms, charged, truncated: row.truncated };
  });
  const summary = {
    version: 1,
    ...reservation,
    chargedNanoUsd,
    inputTokens,
    outputTokens,
    uncertain,
    result: digest(saved),
  };
  return { reservation, summary, calls, saved };
}
export type OrderCalls = ReturnType<typeof checkOrderRecording<OrderPlan[number]>>["calls"];
export type TradeoffCalls = ReturnType<typeof checkOrderRecording<TradeoffPlan[number]>>["calls"];
