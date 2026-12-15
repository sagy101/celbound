import { compareInputs } from "./inputs";
import { z } from "zod";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import { compare } from "./compare";
import type { Provider } from "./budget";
import { sample, sampleOutcomes } from "./synthetic";
import { freeze } from "./snapshot";
import { audience } from "./audience";

const directory = mkdtempSync(join(tmpdir(), "eval-cap-"));
const ledger = join(directory, "reserved.json");
afterEach(() => {
  rmSync(ledger, { force: true });
});
afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});
const input = freeze([sample()]);
const results = sampleOutcomes(input);
const config = { arms: ["deployed", "medium"], draws: 3, capNanoUsd: 100_000_000 };
function fake() {
  return {
    count: vi.fn<Provider["count"]>(() => Promise.resolve(3000)),
    generate: vi.fn<Provider["generate"]>((request) =>
      Promise.resolve({
        model: request.model,
        usage: { input_tokens: 3000, output_tokens: 100 },
        stop_reason: "end_turn",
        content: [
          {
            type: "text",
            text: JSON.stringify({ order: Array.from({ length: 12 }, (_, i) => i + 1) }),
          },
        ],
      }),
    ),
  };
}
it("pairs frozen slots across independent draws, reports usage and refuses ledger reuse", async () => {
  const provider = fake();
  const data = await compare(input, results, config, ledger, provider);
  expect(provider.generate).toHaveBeenCalledTimes(6);
  const serialized = JSON.stringify(provider.generate.mock.calls.map(([body]) => body.messages));
  expect(serialized).not.toMatch(/first|tmdbId|cutoff|start|sourceKey|caseId|events/);
  expect(data.accounting).toMatchObject({
    attempts: 6,
    reservedNanoUsd: 2568000,
    chargedNanoUsd: 2100000,
  });
  expect(data.variants.map((v) => v.metrics.replayed?.count)).toEqual([1, 1]);
  expect(new Set(data.variants.map((v) => v.fingerprint)).size).toBe(2);
  expect(readFileSync(ledger, "utf8")).not.toContain("Quiet");
  await expect(compare(input, results, config, ledger, provider)).rejects.toThrow();
  expect(provider.generate).toHaveBeenCalledTimes(6);
});
it.each([0, 2567999, 100000001])(
  "blocks the complete group outside the cap %i",
  async (capNanoUsd) => {
    const provider = fake();
    await expect(
      compare(input, results, { ...config, capNanoUsd }, ledger, provider),
    ).rejects.toThrow();
    expect(provider.generate).not.toHaveBeenCalled();
  },
);
it("rejects unpriced models, missing token counts and more than 120 requests before generating", async () => {
  const provider = fake();
  await expect(
    compare(input, results, { ...config, arms: ["arbitrary"] }, ledger, provider),
  ).rejects.toThrow();
  provider.count.mockResolvedValueOnce(0);
  await expect(compare(input, results, config, ledger, provider)).rejects.toThrow();
  const grouped = freeze(Array.from({ length: 21 }, (_, i) => ({ ...sample(), caseId: i + 1 })));
  const labels = sampleOutcomes(grouped);
  for (const row of labels.outcomes) row.start = null;
  await expect(compare(grouped, labels, config, ledger, provider)).rejects.toThrow(/120/);
  expect(provider.generate).not.toHaveBeenCalled();
});
it("preserves uncertain charges, counts timeouts, invalid orders and missing usage as fallbacks", async () => {
  const provider = fake();
  provider.generate
    .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({
      model: "claude-haiku-5-5",
      usage: { input_tokens: 3000, output_tokens: 100 },
      stop_reason: "end_turn",
      content: [{ type: "text", text: '{"order":[1,1]}' }],
    });
  const data = await compare(input, results, config, ledger, provider);
  expect(data.accounting.chargedNanoUsd).toBe(2256000);
  expect(data.variants.map((v) => v.metrics.fallbacks)).toEqual([1, 2]);
  expect(data.variants[0]?.metrics.replayed?.mrr).toBe(1);
});
it("stops after inconsistent usage and retains the complete reservation", async () => {
  const provider = fake();
  provider.generate.mockResolvedValueOnce({
    model: "claude-haiku-5-5",
    usage: { input_tokens: 5000, output_tokens: 100 },
  });
  await expect(compare(input, results, config, ledger, provider)).rejects.toThrow(/reservation/);
  expect(provider.generate).toHaveBeenCalledTimes(1);
  expect(readFileSync(ledger, "utf8")).toContain("2568000");
});
it("rejects future ratings and compares the five audience policies on the same pool", async () => {
  const s = sample();
  const mal = { mean: 9.3, votes: 2500, at: s.cutoff };
  const use = (at: number) =>
    freeze([{ ...s, candidates: s.candidates.map((c) => ({ ...c, mal: { ...mal, at } })) }]);
  expect(() => use(s.cutoff + 1)).toThrow();
  const data = use(s.cutoff);
  const report = await audience(data, sampleOutcomes(data));
  expect(report.map((r) => r.policy)).toEqual(["anilist", "none", "mal", "blend", "malRaw"]);
  expect(report.map((r) => r.scored.count)).toEqual([1, 1, 1, 1, 1]);
  expect(report[2]?.matched).toBe(12);
});

it("keeps comparisons isolated by output ceiling, model, effort and prompt", async () => {
  const provider = fake();
  await compare(
    input,
    results,
    {
      ...config,
      draws: 1,
      arms: ["deployed", "long", "adaptive", "sonnet", "sonnetMedium", "rubric"],
    },
    ledger,
    provider,
  );
  const [deployed, long, adaptive, sonnet, medium, rubric] = provider.generate.mock.calls.map(
    ([body]) => body,
  );
  expect(long).toEqual({ ...deployed, max_tokens: 2048 });
  expect(adaptive).toEqual({ ...long, thinking: { type: "adaptive" } });
  expect(sonnet).toEqual({ ...adaptive, model: "claude-sonnet-5-5" });
  expect(medium).toEqual({
    ...sonnet,
    output_config: { ...sonnet?.output_config, effort: "medium" },
  });
  expect(rubric?.messages).toEqual(deployed?.messages);
  expect(rubric?.system).not.toBe(deployed?.system);
});
it("moves a near tie only with strong audience evidence and refuses absent evidence", async () => {
  const basis = sample();
  // Keep a third high-quality wildcard fixed while the other two compete.
  const first = basis.candidates
    .slice(0, 3)
    .map((c) => ({ ...c, popularity: 1, quality: c.id === 3 ? 98 : c.id === 1 ? 72 : 74 }));
  const make = (votes: number) =>
    freeze([
      {
        ...basis,
        events: [],
        candidates: first.map((c) => ({
          ...c,
          mal: { mean: c.id === 3 ? 10 : c.id === 1 ? 9 : 5, votes, at: basis.cutoff },
        })),
      },
    ]);
  await expect(audience(input, results)).rejects.toThrow(/No MAL/);
  const weak = make(1),
    strong = make(20000);
  const before = await audience(weak, sampleOutcomes(weak));
  const after = await audience(strong, sampleOutcomes(strong));
  // One rating can move raw MAL. The blend still favors AniList at such low support.
  expect(before.find((arm) => arm.policy === "malRaw")?.scored.mrr).toBe(1);
  expect(before[3]?.scored.mrr).toBe(0.5);
  expect(after[3]?.scored.mrr).toBe(1);
  expect(after[0]?.scored.mrr).toBe(0.5);
});

it("uses adaptive answers without retaining reasoning and rejects ambiguous or incomplete replies", async () => {
  const provider = fake();
  const text = {
    type: "text",
    text: JSON.stringify({ order: Array.from({ length: 12 }, (_, i) => i + 1) }),
  };
  const thinking = { type: "thinking", thinking: "private scratch" };
  const redacted = { type: "redacted_thinking", data: "private scratch" };
  for (const content of [
    [thinking, text],
    [text, text],
    [thinking, text],
    [text, thinking],
    [text],
    [redacted, thinking, text],
    [redacted, text],
    [thinking],
    [{ type: "tool_use" }, text],
  ]) {
    provider.generate.mockImplementationOnce((body) =>
      Promise.resolve({
        model: body.model,
        usage: { input_tokens: 3000, output_tokens: 100 },
        stop_reason: "end_turn",
        content,
      }),
    );
  }
  const data = await compare(
    input,
    results,
    { ...config, arms: ["adaptive", "sonnet", "deployed"] },
    ledger,
    provider,
  );
  expect(data.variants.map((v) => v.metrics.used)).toEqual([2, 0, 1]);
  expect(JSON.stringify(data)).not.toContain("private scratch");
});

it.each([
  { model: "claude-sonnet-5-5", usage: { input_tokens: 3000, output_tokens: 100 } },
  { model: "claude-haiku-5-5", usage: { input_tokens: 3000, output_tokens: 257 } },
  {
    model: "claude-haiku-5-5",
    usage: { input_tokens: 2999, cache_read_input_tokens: 1, output_tokens: 100 },
  },
])("halts the group on model or usage inconsistency", async (receipt) => {
  const provider = fake();
  provider.generate.mockResolvedValueOnce(receipt);
  await expect(compare(input, results, config, ledger, provider)).rejects.toThrow(/reservation/);
  expect(provider.generate).toHaveBeenCalledTimes(1);
});

it("isolates signed preferences and matching traits in the actual model requests", async () => {
  const s = sample();
  const names = Array.from({ length: 20 }, (_, i) => "Tag: Fiction" + String(i).padStart(2, "0"));
  s.context = Object.fromEntries(names.map((name, i) => [name, i < 16 ? 20 : -2]));
  for (const c of s.candidates) c.features = Object.fromEntries(names.map((name) => [name, 1]));
  const frozen = freeze([s]);
  const provider = fake();
  const run = await compare(
    frozen,
    sampleOutcomes(frozen),
    { ...config, arms: ["deployed", "relevant", "signed", "aligned"], draws: 1 },
    ledger,
    provider,
  );
  const requests = provider.generate.mock.calls.map(([req]) => req);
  expect(requests).toHaveLength(4);
  const [original, relevant, signed, aligned] = requests;
  expect(relevant).toEqual(original);
  expect(run.variants.map((v) => v.changedBallots)).toEqual([0, 0, 1, 1]);
  for (const request of [signed, aligned]) {
    expect(request).toEqual({ ...original, messages: request?.messages });
  }
  const ballot = z.strictObject({
    preferences: z.array(z.tuple([z.string(), z.int()])).max(16),
    candidates: z
      .array(
        z.strictObject({
          slot: z.int().positive(),
          quality: z.number().nullable(),
          recommended: z.boolean(),
          traits: z.array(z.string()).max(10),
        }),
      )
      .max(30),
  });
  const read = (body: typeof original) =>
    ballot.parse(JSON.parse(body?.messages[0]?.content ?? "null"));
  const control = read(original);
  const past = read(signed);
  const both = read(aligned);
  expect(past.candidates).toEqual(control.candidates);
  expect(past.preferences).toHaveLength(16);
  expect(past.preferences.filter(([, v]) => v < 0)).toEqual(
    names.slice(16).map((name) => [name, -11]),
  );
  expect(past.preferences.filter(([, v]) => v > 0)).toEqual(control.preferences.slice(0, 12));
  expect(both.preferences).toEqual(past.preferences);
  for (const [index, slot] of both.candidates.entries()) {
    expect(slot).toEqual({ ...control.candidates[index], traits: slot.traits });
    expect(slot.traits).toHaveLength(10);
    expect(slot.traits).toEqual(expect.arrayContaining(names.slice(16)));
  }
});

it("keeps the original ballot and counts no change for a history with no shared traits", async () => {
  const s = sample();
  for (const c of s.candidates) c.features = { "Tag: Other": 1 };
  const frozen = freeze([s]);
  const provider = fake();
  const result = await compare(
    frozen,
    sampleOutcomes(frozen),
    { ...config, arms: ["deployed", "relevant", "signed", "aligned"], draws: 1 },
    ledger,
    provider,
  );
  expect(result.variants.map((v) => v.changedBallots)).toEqual([0, 0, 0, 0]);
  const bodies = provider.generate.mock.calls.map(([body]) => body);
  expect(bodies).toHaveLength(4);
  for (const b of bodies) expect(b).toEqual(bodies[0]);
  const summary = await compareInputs(frozen);
  expect(summary.cases).toMatchObject([
    { originalRetained: true, aligned: { eligible: true, preferences: 1, matched: 0 } },
  ]);
});

it("retains weight and relevance order when no evidence is displaced", async () => {
  const s = sample();
  s.context = { "Tag: Z": -1 };
  for (const c of s.candidates) c.features = { "Tag: Z": 1, "Tag: Quiet": 0.5 };
  const frozen = freeze([s]);
  const provider = fake();
  const result = await compare(
    frozen,
    sampleOutcomes(frozen),
    { ...config, arms: ["deployed", "relevant", "signed", "aligned"], draws: 1 },
    ledger,
    provider,
  );
  const requests = provider.generate.mock.calls.map(([r]) => r);
  expect(requests).toHaveLength(4);
  for (const request of requests) expect(request).toEqual(requests[0]);
  expect(result.variants.map((v) => v.changedBallots)).toEqual([0, 0, 0, 0]);
});

it("keeps labels separate and detects a substituted order, request or failure on replay", async () => {
  const { attachRecording } = await import("./recording");
  const provider = fake();
  provider.generate.mockRejectedValueOnce(new TypeError("interrupted"));
  const data = await compare(input, results, config, ledger, provider);
  const [first, second] = data.variants;
  if (!first || !second) throw Error("Expected two arms");
  const { recorded, receipt } = first;
  expect(JSON.stringify(recorded)).not.toMatch(
    /followedThrough|start|manual|candidate|messages|Quiet/,
  );
  expect(receipt.plan.requests).toHaveLength(1);
  expect(receipt.plan.requests[0]).toMatchObject({ effort: "low", model: "claude-haiku-5-5" });
  expect(receipt.plan.draws).toBe(3);
  const attached = attachRecording(input, results, receipt, recorded);
  expect(attached.outcomes[0]?.draws[0]).toEqual({ failure: "transport" });
  expect(attached.outcomes[0]?.draws).toHaveLength(3);
  const relabelled = {
    ...results,
    outcomes: results.outcomes.map((row) => ({ ...row, start: null })),
  };
  expect(attachRecording(input, relabelled, receipt, recorded).outcomes[0]?.start).toBeNull();
  expect(() => attachRecording(input, results, receipt, second.recorded)).toThrow();
  for (const patch of [
    { model: "different" },
    { effort: "medium" },
    { sha256: "b".repeat(64) },
    { caseId: 5 },
  ]) {
    const altered = structuredClone(receipt);
    Object.assign(altered.plan.requests[0] ?? {}, patch);
    expect(() => attachRecording(input, results, altered, recorded)).toThrow();
  }
  const swapped = structuredClone(recorded);
  swapped.rows[0]?.draws.reverse();
  expect(() => attachRecording(input, results, receipt, swapped)).toThrow();
  expect(() => attachRecording(input, results, receipt, { ...recorded, rows: [] })).toThrow();
  expect(provider.generate).toHaveBeenCalledTimes(6);
});

it("captures before outcomes exist and distinguishes prompts even with identical orders", async () => {
  const { capture } = await import("./compare");
  const { recordedReport } = await import("./report");
  const { markdown } = await import("./report-markdown");
  const { digest } = await import("./snapshot");
  const provider = fake();
  const session = await capture(
    input,
    { ...config, arms: ["deployed", "rubric"], draws: 1 },
    ledger,
    provider,
  );
  const [standard, rubric] = session.variants;
  if (!standard || !rubric) throw Error("Missing plans");
  expect(standard.recorded.rows).toEqual(rubric.recorded.rows);
  const request = (i: number) => provider.generate.mock.calls[i]?.[0];
  expect(standard.receipt.plan.requests[0]?.sha256).toBe(digest(request(0) ?? {}));
  expect(rubric.receipt.plan.requests[0]?.sha256).toBe(digest(request(1) ?? {}));
  expect(standard.receipt.plan.requests[0]?.sha256).not.toBe(
    rubric.receipt.plan.requests[0]?.sha256,
  );
  const summary = await recordedReport(input, results, standard.receipt, standard.recorded);
  expect(summary.recording?.receipt).toBe(digest(standard.receipt));
  expect(summary.recording?.arm).toBe("deployed");
  expect(markdown(summary)).toContain(digest(standard.receipt));
  expect(markdown(summary)).not.toMatch(/tmdbId|caseId|Quiet/);
  await expect(recordedReport(input, results, rubric.receipt, standard.recorded)).rejects.toThrow();
  expect(provider.generate).toHaveBeenCalledTimes(2);
});

it("freezes the supplied labels before provider work begins", async () => {
  const labels = sampleOutcomes(input);
  const pending = compare(input, labels, config, ledger, fake());
  const row = labels.outcomes[0];
  if (!row) throw Error("Missing start");
  row.start = null;
  const session = await pending;
  expect(session.variants.map((v) => v.metrics.replayed?.count)).toEqual([1, 1]);
});
