import { z } from "zod";
import { storyPilot } from "../src/features/discover/evaluation/story-pilot";
import { capture } from "../src/features/discover/evaluation/compare";
import { options } from "../src/features/discover/evaluation/budget";
import { digest } from "../src/features/discover/evaluation/snapshot";
import { ComparisonError, summarizeMeasurements } from "./anthropic-comparison";
import { comparisonKey, pilotRun, privateRun, type StudyHold } from "./paid-run";
import { privateManifest } from "./evaluation-files";

const standard = z.tuple([
  z.literal("--live"),
  z.string().min(1),
  z.literal("--out"),
  z.string().min(1),
  z.literal("--arms"),
  z.string(),
  z.literal("--draws"),
  z.enum(["1", "2", "3"]),
  z.literal("--max-usd"),
  z.string().regex(/^0\.\d{1,9}$/),
]);

const pilot = z.tuple([
  z.literal("--adaptive-pilot"),
  z.string().min(1),
  z.literal("--out"),
  z.string().min(1),
  z.literal("--max-usd"),
  z.literal("1.00"),
]);

function parseCommand(args: string[]) {
  if (args[0] === "--adaptive-pilot") {
    const [, source, , target] = pilot.parse(args);
    return { source, target, settings: { mode: "adaptive-pilot", capNanoUsd: 1_000_000_000 } };
  }
  const [, source, , target, , arms, , draws, , usd] = standard.parse(args);
  const variants = arms.split(",");
  if (variants.some((v) => v === "sonnet" || v === "sonnetMedium"))
    throw new ComparisonError("Sonnet requires the matched adaptive pilot.");
  return {
    source,
    target,
    settings: {
      arms: variants,
      draws: Number(draws),
      capNanoUsd: Number(usd.slice(2).padEnd(9, "0")),
    },
  };
}

export async function runStoryPilot(
  args: string[],
  credential: string | undefined,
  send: typeof fetch,
  hold?: StudyHold,
) {
  const { provider, measurements, reservation, checkpoint, complete } = pilotRun(
    args,
    ["--stories-pilot"],
    credential,
    send,
    hold,
  );
  const started = Date.now();
  const { summary, recording } = await storyPilot(provider, reservation, (result) => {
    checkpoint({ attempt: measurements.length, ...result });
  });
  if (measurements.length !== summary.attempts) throw Error("Attempt count mismatch");
  const report = {
    started,
    elapsedMs: Date.now() - started,
    ...summarizeMeasurements(measurements),
    ...summary,
  };
  complete(recording, report);
  return report;
}

export async function runCapture(
  args: string[],
  credential: string | undefined,
  send: typeof fetch,
  hold?: StudyHold,
) {
  const { source, target, settings } = parseCommand(args);
  const config = options.parse(settings);
  const key = comparisonKey(credential);
  const input = privateManifest(source);
  const { provider, measurements, reservation, save } = privateRun(target, key, send, hold);
  const started = Date.now();
  const { variants, accounting, schedule } = await capture(input, settings, reservation, provider);
  const elapsedMs = Date.now() - started;
  if (measurements.length !== accounting.attempts) throw Error("Attempt count mismatch");
  const summaries = variants.map(
    ({ arm, receipt, recorded, chargedNanoUsd, fingerprint, changedBallots, attemptIndices }) => {
      save(arm + ".receipt", receipt);
      save(arm + ".recording", recorded);
      const results = recorded.rows.flatMap((row) => row.draws);
      const failures = results.flatMap((d) => ("failure" in d ? [d.failure] : []));
      const request = receipt.plan.requests[0];
      if (!request) throw Error("Missing request");
      return {
        arm,
        model: request.model,
        effort: request.effort,
        receipt: digest(receipt),
        fingerprint,
        changedBallots,
        attempts: results.length,
        valid: results.length - failures.length,
        timeouts: failures.filter((f) => f === "timeout").length,
        invalid: failures.filter((f) => f === "invalid").length,
        transport: failures.filter((f) => f === "transport").length,
        chargedNanoUsd,
        ...summarizeMeasurements(
          attemptIndices.map((index) => {
            const sample = measurements[index];
            if (!sample) throw Error("Missing comparison measurement");
            return sample;
          }),
        ),
      };
    },
  );
  const summary = {
    version: 1,
    sha256: input.sha256,
    started,
    elapsedMs,
    config,
    schedule,
    accounting,
    variants: summaries,
  };
  save("summary", summary);
  return summary;
}
