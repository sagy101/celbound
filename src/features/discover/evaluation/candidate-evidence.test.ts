import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import type { Provider } from "./budget";
import { capture } from "./compare";
import { comparisonBallots, requestsFor } from "./inputs";
import { pairedReport } from "./paired-report";
import { digest, freeze, readFrozen } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

const settings = {
  arms: ["rubric", "relevance", "connection"],
  draws: 3,
  capNanoUsd: 100_000_000,
};

function fixture() {
  const s = sample();
  s.candidates = s.candidates.slice(0, 4);
  const [first, second, third] = s.candidates;
  if (!first || !second || !third) throw Error("Missing candidates");
  first.features = Object.fromEntries(
    [1, 0.986, 0.94, 0.819, 0.7, 0.6, 0.5, 0.38, 0.3, 0.11, 0.05].map((weight, i) => [
      i === 0 ? "Tag: Quiet" : "Tag: signal " + String(i),
      weight,
    ]),
  );
  first.recommended = true;
  first.connection = "caught-up";
  second.recommended = true;
  second.connection = "finished";
  third.recommended = true;
  s.candidates.reverse();
  return freeze([s]);
}

it("adds only relevance to the rubric's existing ten traits, then only the connection", async () => {
  const frozen = fixture();
  const ballots = await comparisonBallots(readFrozen(JSON.stringify(frozen)));
  const [item] = ballots;
  if (!item) throw Error("Missing ballot");
  const { input } = item;
  const [base] = requestsFor(ballots, "rubric");
  const [weighted] = requestsFor(ballots, "relevance");
  const [links] = requestsFor(ballots, "connection");
  if (!base || !weighted || !links) throw Error("Missing variants");
  const scores = [100, 99, 94, 82, 70, 60, 50, 38, 30, 11];
  const expected = input.candidates.map((candidate, i) => {
    const id = frozen.slots[0]?.[i];
    return {
      ...candidate,
      traits: candidate.traits.map((name, j) => [name, id === 1 ? scores[j] : 100]),
    };
  });
  expect(expected.find((c) => c.traits.length === 10)?.traits.map((t) => t[1])).toEqual(scores);
  const withSources = expected.map((c, i) => {
    const id = frozen.slots[0]?.[i] ?? 0;
    return { ...c, connection: ["caught-up", "finished", "unknown", "none"][id - 1] };
  });
  expect(base.request.messages[0]?.content).toBe(JSON.stringify(input));
  expect(base.request.output_config.effort).toBe("low");
  for (const [plan, candidates] of [
    [weighted, expected],
    [links, withSources],
  ] as const) {
    expect(plan.request).toEqual({
      ...base.request,
      messages: [
        { role: "user", content: JSON.stringify({ preferences: input.preferences, candidates }) },
      ],
    });
    expect(plan.changed).toBe(true);
  }
});

it("leaves prior manifests intact and distinguishes an absent source from no recommendation", async () => {
  const s = sample();
  s.candidates = s.candidates.map((c) => ({ ...c, recommended: c.id === 1 }));
  const f = freeze([s]);
  expect(f.cases).toStrictEqual([s]);
  const ballots = await comparisonBallots(f);
  const [plan] = requestsFor(ballots, "connection");
  const message = plan?.request.messages[0]?.content ?? "";
  expect(message.match(/"connection":"unknown"/g)).toHaveLength(1);
  expect(message.match(/"connection":"none"/g)).toHaveLength(11);
});

it.each([
  [false, "caught-up"],
  [false, "finished"],
  [false, "unknown"],
  [true, "none"],
  [true, "private title"],
])("rejects contradictory or arbitrary connection labels (%s, %s)", (recommended, connection) => {
  const s = sample();
  expect(() =>
    freeze([{ ...s, candidates: [{ ...s.candidates[0], recommended, connection }] }]),
  ).toThrow();
});

function offline() {
  const dir = mkdtempSync(join(tmpdir(), "metadata-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const provider = {
    count: vi.fn<Provider["count"]>(() => Promise.resolve(3000)),
    generate: vi.fn<Provider["generate"]>((r) =>
      Promise.resolve({
        model: r.model,
        usage: { input_tokens: 3000, output_tokens: 50 },
        stop_reason: "end_turn",
        content: [{ type: "text", text: '{"order":[1,2,3,4]}' }],
      }),
    ),
  };
  return { provider, ledger: join(dir, "reserved") };
}

it("captures and replays matched three-draw groups, rejecting a swapped evidence level", async () => {
  const input = fixture();
  const { ledger, provider } = offline();
  const { variants, accounting } = await capture(input, settings, ledger, provider);
  expect(accounting).toMatchObject({ attempts: 9, uncertain: 0 });
  expect(provider.count).toHaveBeenCalledTimes(3);
  expect(provider.generate).toHaveBeenCalledTimes(9);
  expect(variants.map((v) => v.changedBallots)).toEqual([0, 1, 1]);
  const [base, weighted, links] = variants;
  if (!base || !weighted || !links) throw Error("Missing captures");
  for (const [i, v] of variants.entries()) {
    const req = provider.count.mock.calls[i]?.[0];
    if (!req) throw Error("Missing count");
    expect(v.receipt.plan.requests[0]?.sha256).toBe(digest(req));
    for (let first = 0; first < 9; first += 3) {
      const round = provider.generate.mock.calls
        .slice(first, first + 3)
        .map(([generated]) => generated);
      expect(round).toContainEqual(req);
    }
  }
  const labels = sampleOutcomes(input);
  for (const [a, b] of [
    [base, weighted],
    [weighted, links],
  ] as const) {
    const result = await pairedReport(input, labels, a, b);
    expect(result).toMatchObject({
      drawsPerBallot: 3,
      paired: { ties: 1 },
      apiCalls: 0,
      challenger: { fallbacks: 0 },
    });
  }
  await expect(pairedReport(input, labels, base, { ...links, arm: "relevance" })).rejects.toThrow(
    /mismatch/,
  );
});

it("refuses the entire metadata group before generation when it exceeds the allowance", async () => {
  const { ledger, provider } = offline();
  await expect(
    capture(fixture(), { ...settings, capNanoUsd: 1 }, ledger, provider),
  ).rejects.toThrow(/cap/);
  expect(provider.generate).not.toHaveBeenCalled();
});
