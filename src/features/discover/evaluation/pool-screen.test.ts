import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { RankingInput } from "../../../integrations/anthropic/client";
import type { Provider } from "./budget";
import { compare } from "./compare";
import { comparisonBallots } from "./inputs";
import { poolScreen } from "./pool-screen";
import { countPairedGroups } from "./paired-interval";
import { digest, pair, publicationTime } from "./snapshot";

// A script can solve each contrast from the anonymous preferences alone.
function matches({ preferences, candidates }: RankingInput) {
  return candidates.filter((candidate) =>
    preferences.every(([trait, weight]) =>
      weight > 0 ? candidate.traits.includes(trait) : !candidate.traits.includes(trait),
    ),
  );
}

it("pairs twelve distinct larger ballots with one unambiguous reference each", async () => {
  const screen = poolScreen();
  const { manifest, labels, references } = screen;
  expect(poolScreen()).toEqual(screen);
  expect(references.map((r) => r.group)).toEqual(
    ["conflict", "popularity", "distractors", "unusual"].flatMap((name) => [name, name, name]),
  );
  expect(new Set(manifest.cases.map(publicationTime)).size).toBe(12);
  expect(countPairedGroups(manifest, manifest.cases, new Map())).toBe(8);
  const ballots = await comparisonBallots(manifest);
  expect(new Set(ballots.map(({ input }) => digest(input))).size).toBe(12);
  const positions = new Set<number>();
  for (const [i, { s, row, slots }] of pair(manifest, labels).entries()) {
    const ballot = ballots[i];
    const rule = references[i];
    if (!ballot || !rule || !row.start) throw Error("Missing fictional target");
    expect(slots.length).toBeGreaterThanOrEqual(20);
    expect(slots.length).toBeLessThanOrEqual(30);
    expect(slots).toHaveLength(s.candidates.length);
    expect(new Set(s.candidates.flatMap((c) => c.genres)).size).toBeGreaterThan(6);
    expect(rule.caseId).toBe(s.caseId);
    expect(rule.rationale.trim()).not.toBe("");
    expect(row.start.id).toBe(rule.target);
    expect(row.draws).toEqual([]);
    const position = slots.indexOf(rule.target) + 1;
    expect(matches(ballot.input).map((c) => c.slot)).toEqual([position]);
    for (const [trait] of ballot.input.preferences) {
      expect(
        ballot.input.candidates.filter((c) => c.traits.includes(trait)).length,
      ).toBeGreaterThan(1);
    }
    positions.add(position);
  }
  expect(positions.size).toBeGreaterThanOrEqual(6);
  expect([...positions].some((slot) => slot <= 6)).toBe(true);
  expect([...positions].some((slot) => slot > 15)).toBe(true);
});

it("switches the intended choice across opposite profiles on each shared catalog", async () => {
  const ballots = await comparisonBallots(poolScreen().manifest);
  let unchangedOrder = 0;
  for (const i of [0, 3, 6, 9]) {
    const a = ballots[i]?.input;
    const b = ballots[i + 1]?.input;
    if (!a || !b) throw Error("Missing reversal");
    const catalog = (input: RankingInput) =>
      input.candidates
        .map(({ traits, quality, recommended }) => digest({ traits, quality, recommended }))
        .sort();
    expect(catalog(a)).toEqual(catalog(b));
    if (digest(a.candidates) === digest(b.candidates)) unchangedOrder++;
    expect(matches(a)[0]?.traits).not.toEqual(matches(b)[0]?.traits);
    expect(matches({ ...a, preferences: b.preferences })[0]?.traits).toEqual(matches(b)[0]?.traits);
  }
  expect(unchangedOrder).toBeGreaterThanOrEqual(2);
});

it("can promote every intended choice over a position-only control in a bounded replay", async () => {
  const { manifest, labels } = poolScreen();
  const inputs = new Map(
    (await comparisonBallots(manifest)).map(({ input }) => [JSON.stringify(input), input]),
  );
  const provider: Provider = {
    count: () => Promise.resolve(3150), // 3,000 tokens plus the provider's 5% pad
    generate: ({ messages, model, thinking }) => {
      const input = inputs.get(messages[0]?.content ?? "");
      if (!input) throw Error("Unexpected ballot");
      const first = thinking.type === "adaptive" ? matches(input)[0]?.slot : undefined;
      const order = input.candidates.map((c) => c.slot);
      if (first) order.unshift(...order.splice(first - 1, 1));
      return Promise.resolve({
        model,
        usage: { input_tokens: 3000, output_tokens: 100 },
        stop_reason: "end_turn",
        content: [{ type: "text", text: JSON.stringify({ order }) }],
      });
    },
  };
  const directory = mkdtempSync(join(tmpdir(), "pool-screen-"));
  try {
    const result = await compare(
      manifest,
      labels,
      { arms: ["deployed", "adaptive"], draws: 3, capNanoUsd: 100_000_000 },
      join(directory, "hold.json"),
      provider,
    );
    expect(result.accounting).toMatchObject({
      attempts: 72,
      reservedNanoUsd: 64_152_000,
      uncertain: 0,
    });
    const [fixed, aligned] = result.variants;
    expect(fixed?.metrics.used).toBe(36);
    expect(fixed?.metrics.replayed?.hits).toBeLessThan(1);
    expect(aligned?.metrics.used).toBe(36);
    expect(aligned?.metrics.replayed).toMatchObject({ count: 12, topOne: 1 });
  } finally {
    rmSync(directory, { recursive: true });
  }
});
