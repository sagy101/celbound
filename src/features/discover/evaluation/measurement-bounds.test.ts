import { expect, it } from "vitest";
import { cost } from "./budget";
import { measurementBounds } from "./measurement-bounds";

const haiku = "claude-haiku-5-5";
const sonnet = "claude-sonnet-5-5";

function replay(model: string, attempts: number, draws: number, holds: number[]) {
  const limit = model === haiku ? 256 : 2048;
  const valid = attempts - holds.length;
  // Actual usage need not be a padded count. A different ballot can use more
  // than the timed-out ballot's limit.
  const inputTokens = valid * (attempts === draws ? 1000 : 1345);
  const outputTokens = valid * 20;
  const retained = holds.reduce((total, input) => total + cost(model, input, limit), 0);
  return measurementBounds(
    {
      model,
      attempts,
      valid,
      invalid: 0,
      timeouts: holds.length,
      transport: 0,
      uncertain: holds.length,
      truncated: 0,
      inputTokens,
      outputTokens,
      chargedNanoUsd: retained + cost(model, inputTokens, outputTokens),
      p50Ms: 10,
      p95Ms: 10,
    },
    limit,
    draws,
  );
}

it.each([
  [haiku, 1, 1, 1],
  [haiku, 3, 3, 3],
  [sonnet, 3, 3, 2],
  [sonnet, 6, 3, 1],
] as const)(
  "requires a reachable input reservation for %s, %i attempts, %i draws, %i uncertain",
  (model, attempts, draws, uncertain) => {
    const check = (limit: number) =>
      replay(model, attempts, draws, Array<number>(uncertain).fill(limit));
    // The pad increases from 64 to 65 between raw counts 1280 and 1281.
    expect(() => check(1344)).not.toThrow();
    expect(() => check(1346)).not.toThrow();
    expect(() => check(1345)).toThrow(/reservation/);
  },
);

it("allows distinct ballots whose valid reservations average to an unreachable count", () => {
  expect(() => replay(haiku, 2, 1, [1344, 1346])).not.toThrow();
});
