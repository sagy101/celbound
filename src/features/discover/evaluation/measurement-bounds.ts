import { cost, maximumPreflightInput, minimumPreflightInput, paddedInput } from "./budget";

export { maximumPreflightInput, minimumPreflightInput };

interface AggregateUsage {
  model: string;
  attempts: number;
  valid: number;
  invalid: number;
  timeouts: number;
  transport: number;
  uncertain: number;
  truncated: number;
  inputTokens: number;
  outputTokens: number;
  chargedNanoUsd: number;
  p50Ms: number;
  p95Ms: number;
}

export function measurementBounds(row: AggregateUsage, limit: number, draws: number) {
  const known = row.attempts - row.uncertain;
  if (
    row.valid + row.timeouts + row.invalid + row.transport !== row.attempts ||
    row.uncertain < row.timeouts + row.transport ||
    known < row.valid ||
    row.truncated > row.invalid ||
    row.p50Ms > row.p95Ms ||
    (row.attempts === 1 && row.p50Ms !== row.p95Ms) ||
    row.inputTokens < known ||
    row.inputTokens > known * maximumPreflightInput ||
    row.outputTokens < row.valid ||
    row.outputTokens > known * limit
  )
    throw Error("Inconsistent capture measurements");
  return { ...reservationBounds(row, known, limit, draws), minimumMs: minimumDuration(row) };
}

// Nearest-rank percentiles constrain the two slowest bands of sequential
// attempts. Each duration was rounded separately to the nearest millisecond.
function minimumDuration({ attempts, p50Ms, p95Ms }: AggregateUsage) {
  const median = Math.ceil(0.5 * attempts);
  const high = Math.ceil(0.95 * attempts);
  return (
    (high - median) * Math.max(0, p50Ms - 0.5) + (attempts - high + 1) * Math.max(0, p95Ms - 0.5)
  );
}

// Uncertain attempts retain their entire reservation. Known calls reserve the
// output limit even when the provider uses fewer tokens. Only totals are saved.
function reservationBounds(row: AggregateUsage, known: number, limit: number, draws: number) {
  const price = (input: number, calls: number) => cost(row.model, input, limit * calls);
  const retained = row.chargedNanoUsd - cost(row.model, row.inputTokens, row.outputTokens);
  if (
    retained < price(minimumPreflightInput * row.uncertain, row.uncertain) ||
    retained > price(maximumPreflightInput * row.uncertain, row.uncertain) ||
    retained % cost(row.model, 1, 0) !== 0
  )
    throw Error("Impossible retained reservation");
  // A lone uncertain draw or repeats of one ballot reveal an exact hold.
  // Different ballots can have a mean that no single preflight could produce.
  const oneBallot = row.attempts === draws && row.uncertain > 0;
  if (oneBallot || row.uncertain === 1) {
    const input = (retained / row.uncertain - price(0, 1)) / cost(row.model, 1, 0);
    if (!paddedInput.safeParse(input).success) throw Error("Impossible retained reservation");
  }
  if (oneBallot) {
    const hold = retained / row.uncertain;
    if (hold * known < price(row.inputTokens, known))
      throw Error("Impossible repeated reservation");
    const total = hold * draws;
    return { minimum: total, maximum: total };
  }
  return {
    minimum: retained + price(Math.max(minimumPreflightInput * known, row.inputTokens), known),
    maximum: retained + price(maximumPreflightInput * known, known),
  };
}
