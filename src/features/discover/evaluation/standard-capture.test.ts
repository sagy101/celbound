import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { capture } from "./compare";
import { comparisonBallots, requestsFor } from "./inputs";
import { pairedReport } from "./paired-report";
import { recordingPlan } from "./recording";
import { recordedReport } from "./report";
import { digest, freeze, type Frozen } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

const first = sample();
const later = { ...first, caseId: 2, cutoff: first.cutoff + 1 };
const remapped = {
  ...later,
  candidates: first.candidates.map((c) => (c.id === 1 ? { ...c, tmdbId: 977 } : c)),
};
const conflicts = [
  ["remapped series", remapped],
  ["remapped series in a skipped case", { ...remapped, events: [] }],
  ["tied exclusion", { ...first, caseId: 2, stale: [9] }],
  ["tied skipped case", { ...first, caseId: 2, events: [] }],
] as const;

function run(input: Frozen) {
  const root = mkdtempSync(join(tmpdir(), "standard-capture-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const ledger = join(root, "ledger");
  const provider = {
    count: vi.fn(() => Promise.resolve(3000)),
    generate: vi.fn(() => Promise.reject(new TypeError("offline"))),
  };
  const config = { arms: ["deployed", "rubric"], draws: 3, capNanoUsd: 100_000_000 };
  return { pending: capture(input, config, ledger, provider), provider, ledger };
}

it.each(conflicts)("blocks %s before standard token counting or reservation", async (_, second) => {
  for (const cases of [
    [first, second],
    [second, first],
  ]) {
    const { pending, provider, ledger } = run(freeze(cases));
    await expect(pending).rejects.toThrow();
    expect(provider.count).not.toHaveBeenCalled();
    expect(provider.generate).not.toHaveBeenCalled();
    expect(existsSync(ledger)).toBe(false);
  }
});

// Recreate a complete legacy recording independently of the current capture gates.
async function readers(input: Frozen) {
  const ballots = await comparisonBallots(input);
  const labels = sampleOutcomes(input);
  for (const row of labels.outcomes) row.start = null;
  function saved(arm: "deployed" | "rubric") {
    const plan = recordingPlan(input, arm, 1, requestsFor(ballots, arm));
    const rows = labels.outcomes.map(({ caseId, draws }, index) => ({
      caseId,
      draws: ballots.some((b) => b.index === index) ? draws : [],
    }));
    const recorded = { planHash: digest(plan), rows };
    return { arm, recorded, receipt: { plan, result: digest(recorded) } };
  }
  const a = saved("deployed");
  return {
    single: () => recordedReport(input, labels, a.receipt, a.recorded),
    paired: () => pairedReport(input, labels, a, saved("rubric")),
  };
}

it.each(conflicts)(
  "rejects %s on replay despite consistent recording hashes",
  async (_, second) => {
    const { single, paired } = await readers(freeze([first, second]));
    await expect.soft(single()).rejects.toThrow();
    await expect.soft(paired()).rejects.toThrow();
  },
);

it("keeps repeated standard ballots with a later exclusion", async () => {
  const input = freeze([first, { ...later, stale: [9] }]);
  const { pending, provider } = run(input);
  expect((await pending).accounting.attempts).toBe(12);
  expect(provider.count).toHaveBeenCalledTimes(4);
  expect(provider.generate).toHaveBeenCalledTimes(12);
  const { single, paired } = await readers(input);
  await expect(single()).resolves.toBeDefined();
  await expect(paired()).resolves.toBeDefined();
});
