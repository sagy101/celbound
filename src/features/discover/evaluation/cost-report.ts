import type { captureSummary } from "./capture-summary";

import { cooldownMs } from "../cooldown";

export function monthlyCost(chargedNanoUsd: number, attempts: number) {
  const usd = (calls: number) => (chargedNanoUsd * calls) / (1_000_000_000 * attempts);
  return {
    usdPer30DaysAtFiveDaily: usd(30 * 5),
    usdPer30DaysAtCooldown: usd(Math.ceil((30 * 86400000) / cooldownMs)),
  };
}

// Only these two policies have receipts tied to the recorded orders.
// Retained reservations are already included in each arm's charge.
export function costReport(summary: ReturnType<typeof captureSummary>) {
  return [summary.incumbent, summary.challenger].map((row) => {
    const { arm, model, effort, attempts, valid, chargedNanoUsd, p50Ms, p95Ms } = row;
    const usd = (count: number, denominator: number) =>
      (chargedNanoUsd * count) / (1_000_000_000 * denominator);
    return {
      arm,
      model,
      effort,
      attempts,
      valid,
      chargedNanoUsd,
      usdPer1000Attempts: usd(1000, attempts),
      usdPer1000Valid: valid ? usd(1000, valid) : null,
      ...monthlyCost(chargedNanoUsd, attempts),
      p50Ms,
      p95Ms,
    };
  });
}
