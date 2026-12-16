import { expect, it, onTestFinished } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { schedule } from "./draw-schedule";
import { comparisonBallots, requestsFor } from "./inputs";
import { pairedReport, preparePairedReport } from "./paired-report";
import { prepareRecording, recordingPlan, type CaptureRun } from "./recording";
import { pairedMarkdown } from "./report-markdown";
import { digest, freeze } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

const manifest = freeze([sample()]);
const labels = sampleOutcomes(manifest);

async function fixture() {
  const ballots = await comparisonBallots(manifest);
  const run: CaptureRun = {
    id: "3f166387-17fa-4237-91a9-1cd340128577",
    schedule,
    arms: ["deployed", "rubric", "medium"],
  };
  // Two known calls and a full retained timeout for deployed. All other calls timed out.
  const recordings = run.arms.map((arm) => {
    const plan = recordingPlan(manifest, arm, 3, requestsFor(ballots, arm), run);
    const order = Array.from({ length: 12 }, (_, i) => i + 1);
    const timeout = { failure: "timeout" };
    const draws =
      arm === "deployed" ? [{ order }, { order }, timeout] : [timeout, timeout, timeout];
    const recorded = { planHash: digest(plan), rows: [{ caseId: 1, draws }] };
    return { arm, recorded, receipt: { plan, result: digest(recorded) } };
  });
  const [deployed, , medium] = recordings;
  if (!deployed || !medium) throw Error("Missing paired arms");
  const summary = {
    version: 1,
    sha256: manifest.sha256,
    started: 1,
    elapsedMs: 50_000,
    schedule,
    config: { arms: run.arms, draws: 3, capNanoUsd: 100_000_000 },
    accounting: {
      attempts: 9,
      uncertain: 7,
      inputTokens: 6020,
      outputTokens: 200,
      chargedNanoUsd: 3_974_000,
      reservedNanoUsd: 4_158_000,
    },
    variants: recordings.map(({ arm, receipt }) => {
      const valid = arm === "deployed" ? 2 : 0;
      return {
        arm,
        model: "claude-haiku-5-5",
        effort: arm === "medium" ? "medium" : "low",
        receipt: digest(receipt),
        fingerprint: digest(receipt.plan),
        changedBallots: 0,
        attempts: 3,
        valid,
        timeouts: 3 - valid,
        invalid: 0,
        transport: 0,
        truncated: 0,
        uncertain: 3 - valid,
        inputTokens: valid * 3010,
        outputTokens: valid * 100,
        chargedNanoUsd: valid ? 1_145_000 : arm === "medium" ? 1_500_000 : 1_329_000,
        p50Ms: valid ? 240 : 6000,
        p95Ms: 6000,
      };
    }),
  };
  return { deployed, medium, summary };
}

it("keeps verified charges independent of previously returned reports", async () => {
  const { deployed, medium, summary } = await fixture();
  const score = await preparePairedReport(manifest, deployed, medium, summary);
  const first = await score(labels);
  if (!first.capture) throw Error("Missing capture");
  first.capture.accounting.chargedNanoUsd = 42;
  first.capture.incumbent.chargedNanoUsd = 42;
  const next = await score(labels);
  expect(next.capture?.accounting).toEqual(summary.accounting);
  expect(next.capture?.incumbent).toEqual(summary.variants[0]);
  const edited = structuredClone(labels);
  const pending = score(edited);
  edited.outcomes.length = 0;
  await expect(pending).resolves.toEqual(next);
});

it("preserves recorded orders and failures when an attachment is edited", async () => {
  const { deployed } = await fixture();
  const recording = prepareRecording(manifest, deployed.receipt, deployed.recorded);
  const first = recording.attach(labels).outcomes[0];
  const order = first?.draws[0];
  const timeout = first?.draws[2];
  if (!order || !("order" in order) || !timeout || !("failure" in timeout))
    throw Error("Missing draws");
  order.order.reverse();
  timeout.failure = "invalid";
  expect(recording.attach(labels).outcomes[0]?.draws).toEqual(deployed.recorded.rows[0]?.draws);
});

it("projects only the verified pair, counting failed attempts and retained charges", async () => {
  const { deployed, medium, summary } = await fixture();
  const report = await pairedReport(manifest, labels, medium, deployed, summary);
  expect(report.costs).toEqual([
    {
      arm: "medium",
      model: "claude-haiku-5-5",
      effort: "medium",
      attempts: 3,
      valid: 0,
      chargedNanoUsd: 1_500_000,
      usdPer1000Attempts: 0.5,
      usdPer1000Valid: null,
      usdPer30DaysAtFiveDaily: 0.075,
      usdPer30DaysAtCooldown: 0.36,
      p50Ms: 6000,
      p95Ms: 6000,
    },
    {
      arm: "deployed",
      model: "claude-haiku-5-5",
      effort: "low",
      attempts: 3,
      valid: 2,
      chargedNanoUsd: 1_145_000,
      usdPer1000Attempts: 1.145 / 3,
      usdPer1000Valid: 0.5725,
      usdPer30DaysAtFiveDaily: 0.05725,
      usdPer30DaysAtCooldown: 0.2748,
      p50Ms: 240,
      p95Ms: 6000,
    },
  ]);
  expect(report.capture?.sha256).toBe(digest(summary));
  expect(report.capture).not.toHaveProperty("costs");
  expect(report.costUsd).toBe(0);
  const md = pairedMarkdown(report);
  expect(md).toContain("| medium | $0.500000 | — | $0.075000 | $0.360000 |");
  expect(md).toContain("| deployed | $0.381667 | $0.572500 | $0.057250 | $0.274800 |");
  expect(md).toContain("720 attempts");
  expect(md).toContain("one-hour cooldown");
});

it("omits projections without a summary and rejects unreconciled charges", async () => {
  const { deployed, medium, summary } = await fixture();
  const report = await pairedReport(manifest, labels, deployed, medium);
  expect(report).not.toHaveProperty("costs");
  expect(report.capture).toBeNull();
  expect(pairedMarkdown(report)).not.toContain("720 attempts");
  summary.accounting.chargedNanoUsd++;
  await expect(pairedReport(manifest, labels, deployed, medium, summary)).rejects.toThrow(
    /reconcile/,
  );
});

it("replays a private capture directory offline with the same quality and cost numbers", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cel-pair-"));
  onTestFinished(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  const save = (name: string, data: object) => {
    const path = join(directory, name + ".json");
    writeFileSync(path, JSON.stringify(data), { mode: 0o600 });
    return path;
  };
  const { deployed, medium, summary } = await fixture();
  const inputs = save("manifest", manifest),
    outcomes = save("labels", labels);
  for (const { arm, recorded, receipt } of [deployed, medium]) {
    save(arm + ".receipt", receipt);
    save(arm + ".recording", recorded);
  }
  save("summary", summary);
  save("reservation", {
    hash: digest(summary.variants.map((variant) => variant.fingerprint)),
    attempts: summary.accounting.attempts,
    reservedNanoUsd: summary.accounting.reservedNanoUsd,
  });
  function compare(mode: string) {
    return spawnSync(
      process.execPath,
      [
        "node_modules/jiti/lib/jiti-cli.mjs",
        "scripts/eval-discover.ts",
        mode,
        inputs,
        outcomes,
        "--run",
        directory,
        "deployed",
        "medium",
      ],
      { env: {}, encoding: "utf8", timeout: 10000 },
    );
  }
  const expected = await pairedReport(manifest, labels, deployed, medium, summary);
  const json = compare("--paired-json");
  expect(json.status, json.stderr).toBe(0);
  expect(JSON.parse(json.stdout)).toEqual(JSON.parse(JSON.stringify(expected)));
  expect(compare("--paired").stdout.trim()).toBe(pairedMarkdown(expected).trim());
  save("medium.receipt", deployed.receipt);
  const denied = compare("--paired-json");
  expect(denied.status).toBe(1);
  expect(denied.stdout).toBe("");
  expect(denied.stderr).not.toContain(directory);
}, 15000);
