import { measurementBounds } from "./measurement-bounds";
import { z } from "zod";
import { arm, comparisonAttemptLimit, savedOptions, type Arm } from "./budget";
import { schedule } from "./draw-schedule";
import { requestsFor, type comparisonBallots } from "./inputs";
import type { CaptureRun } from "./recording";
import { digest, type Frozen, type Outcome } from "./snapshot";

const count = z.int().nonnegative();
const hash = z.hash("sha256");
const totals = {
  attempts: z.int().positive().max(comparisonAttemptLimit),
  chargedNanoUsd: z.int().positive().max(1_000_000_000),
  uncertain: count,
  inputTokens: count,
  outputTokens: count,
};
const measurement = z.strictObject({
  ...totals,
  arm,
  model: z.string(),
  effort: z.string(),
  receipt: hash,
  fingerprint: hash,
  changedBallots: count,
  valid: count,
  timeouts: count,
  invalid: count,
  transport: count,
  truncated: count,
  p50Ms: count,
  p95Ms: count,
});
const schema = z.strictObject({
  version: z.literal(1),
  sha256: hash,
  started: count,
  elapsedMs: count,
  config: savedOptions,
  schedule: z.literal(schedule),
  accounting: z.strictObject({ ...totals, reservedNanoUsd: count }),
  variants: z.array(measurement).max(arm.options.length),
});
type Measurement = z.infer<typeof measurement>;
type Ballots = Awaited<ReturnType<typeof comparisonBallots>>;
interface Replay {
  run: CaptureRun | undefined;
  draws: number;
  summary: { arm: Arm; receipt: string };
  outcomes: Pick<Outcome, "draws">[];
}

function checkUsage(row: Measurement, ballots: Ballots, draws: number) {
  const requests = requestsFor(ballots, row.arm);
  const request = requests[0]?.request;

  if (
    row.model !== request?.model ||
    row.effort !== request.output_config.effort ||
    row.changedBallots !== requests.filter((r) => r.changed).length ||
    row.attempts !== requests.length * draws
  )
    throw Error("Inconsistent capture measurements");
  return measurementBounds(row, request.max_tokens, draws);
}

function selected(rows: Measurement[], replay: Replay) {
  const row = rows.find((r) => r.arm === replay.summary.arm);
  const failures = replay.outcomes.flatMap((o) =>
    o.draws.flatMap((d) => ("failure" in d ? [d.failure] : [])),
  );
  if (
    row?.receipt !== replay.summary.receipt ||
    row.valid !== row.attempts - failures.length ||
    row.timeouts !== failures.filter((f) => f === "timeout").length ||
    row.invalid !== failures.filter((f) => f === "invalid").length ||
    row.transport !== failures.filter((f) => f === "transport").length
  )
    throw Error("Capture does not match recording");
  return row;
}

// Both receipts bind the pair to the same run. Other arms contribute to run totals
// only. Latencies and preflight estimates cannot be reconstructed from rankings.
export function captureSummary(
  raw: object,
  input: Frozen,
  ballots: Ballots,
  incumbent: Replay,
  challenger: Replay,
) {
  const { config, accounting, variants, sha256, elapsedMs } = schema.parse(raw);
  const arms = digest(config.arms);
  if (
    !incumbent.run ||
    sha256 !== input.sha256 ||
    config.draws !== incumbent.draws ||
    arms !== digest(incumbent.run.arms) ||
    arms !== digest(variants.map((r) => r.arm)) ||
    ("mode" in config && (input.cases.length > 5 || ballots.length !== input.cases.length)) ||
    accounting.reservedNanoUsd > config.capNanoUsd ||
    accounting.chargedNanoUsd > accounting.reservedNanoUsd
  )
    throw Error("Capture does not match comparison run");
  const bounds = variants.map((row) => checkUsage(row, ballots, config.draws));
  if (
    accounting.reservedNanoUsd < bounds.reduce((sum, b) => sum + b.minimum, 0) ||
    accounting.reservedNanoUsd > bounds.reduce((sum, b) => sum + b.maximum, 0) ||
    accounting.reservedNanoUsd % (100 * config.draws) !== 0 ||
    bounds.reduce((sum, b) => sum + b.minimumMs, 0) > elapsedMs + 1
  )
    throw Error("Impossible capture reservation or latency");
  for (const key of [
    "attempts",
    "chargedNanoUsd",
    "uncertain",
    "inputTokens",
    "outputTokens",
  ] as const) {
    if (accounting[key] !== variants.reduce((sum, row) => sum + row[key], 0))
      throw Error("Capture totals do not reconcile");
  }
  return {
    sha256: digest(raw),
    policies: variants.length,
    elapsedMs,
    accounting,
    incumbent: selected(variants, incumbent),
    challenger: selected(variants, challenger),
  };
}
