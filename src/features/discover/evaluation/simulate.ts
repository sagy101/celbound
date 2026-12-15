import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audience } from "./audience";
import { compare } from "./compare";
import { sample, sampleOutcomes } from "./synthetic";
import { freeze } from "./snapshot";

// All arms receive the same fictional answer. This isolates price, privacy and scoring plumbing.
export async function simulate() {
  const baseline = sample();
  // Force one conflict outside the top 16 and outside a candidate's first ten traits.
  const common = Object.fromEntries(
    Array.from({ length: 16 }, (_, i) => ["Tag: Common " + String(i), 1]),
  );
  baseline.context = { ...common, "Tag: Conflict": -0.25 };
  for (const candidate of baseline.candidates) {
    candidate.features = {
      ...candidate.features,
      ...common,
      ...(candidate.id === 2 ? { "Tag: Conflict": 0.2 } : {}),
    };
  }
  const candidates = baseline.candidates.map((c, i) => ({
    ...c,
    mal: { mean: i % 2 ? 8 : 7, votes: (i + 1) * 200, at: baseline.cutoff },
  }));
  const input = freeze([{ ...baseline, candidates }]);
  const labels = sampleOutcomes(input);
  const directory = mkdtempSync(join(tmpdir(), "simulated-evaluation-"));
  try {
    const settings = {
      arms: ["deployed", "relevant", "signed", "aligned", "medium", "rubric", "adaptive", "sonnet"],
      draws: 3,
      capNanoUsd: 100_000_000,
    };
    const response = JSON.stringify({ order: candidates.map((_, i) => i + 1) });
    const data = await compare(input, labels, settings, join(directory, "reservation.json"), {
      count: () => Promise.resolve(3000),
      generate: (body) =>
        Promise.resolve({
          model: body.model,
          usage: { input_tokens: 3000, output_tokens: 100 },
          stop_reason: "end_turn",
          content: [{ type: "text", text: response }],
        }),
    });
    return {
      source: "synthetic",
      apiCalls: 0,
      costUsd: 0,
      simulated: data.accounting,
      arms: data.variants.map(({ arm, fingerprint, chargedNanoUsd, metrics, changedBallots }) => ({
        arm,
        fingerprint,
        changedBallots,
        simulatedNanoUsd: chargedNanoUsd,
        scored: metrics.replayed,
      })),
      audience: await audience(input, labels),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
