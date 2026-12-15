import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { z } from "zod";
import { runCapture } from "../../../../scripts/paid-comparison";
import { capture } from "./compare";
import { freeze } from "./snapshot";
import { sample } from "./synthetic";

const names = ["adaptive", "adaptiveMedium", "sonnet", "sonnetMedium"];
const policies = [
  ["claude-haiku-5-5", "low"],
  ["claude-haiku-5-5", "medium"],
  ["claude-sonnet-5-5", "low"],
  ["claude-sonnet-5-5", "medium"],
] as const;
const key = "fictional-key";
const schema = z.object({
  model: z.string(),
  messages: z.array(z.object({ content: z.string() })),
  thinking: z.object({ type: z.string() }),
  max_tokens: z.number(),
  output_config: z.object({ effort: z.string() }),
});

function setup(size: number, omitLast = false) {
  const root = mkdtempSync(join(tmpdir(), "matched-pilot-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const source = join(root, "frozen.json"),
    out = join(root, "trial");
  const cases = Array.from({ length: size }, (_, i) => {
    const s = sample();
    const events =
      omitLast && i === size - 1 ? [] : s.events.map((event) => ({ ...event, weight: i + 1 }));
    return { ...s, caseId: i + 1, publishedAt: s.cutoff + i, events };
  });
  const manifest = freeze(cases);
  writeFileSync(source, JSON.stringify(manifest), { mode: 0o600 });
  const args = ["--adaptive-pilot", source, "--out", out, "--max-usd", "1.00"];
  const ledger = join(out, "reservation.json");
  return { args, manifest, ledger, root };
}

it("reserves the complete four-way comparison before 60 simulated draws", async () => {
  const { args, ledger } = setup(5);
  const counts: string[] = [],
    draws: string[] = [];
  const send = vi.fn<typeof fetch>((url, init) => {
    const raw = z.string().parse(init?.body);
    if (z.string().parse(url).endsWith("/count_tokens")) {
      counts.push(raw);
      return Promise.resolve(Response.json({ input_tokens: 5000 }));
    }
    expect(counts).toHaveLength(20);
    expect(readFileSync(ledger, "utf8")).toContain('"attempts":60,"reservedNanoUsd":975870000');
    draws.push(raw);
    const request = schema.parse(JSON.parse(raw));
    return Promise.resolve(
      Response.json({
        model: request.model,
        usage: { input_tokens: 5000, output_tokens: 500 },
        stop_reason: "end_turn",
        content: [
          { type: "redacted_thinking" },
          { type: "text", text: '{"order":[1,2,3,4,5,6,7,8,9,10,11,12]}' },
        ],
      }),
    );
  });
  const result = await runCapture(args, key, send);
  expect(result.config).toMatchObject({ arms: names, draws: 3, capNanoUsd: 1_000_000_000 });
  expect(result.accounting).toMatchObject({
    attempts: 60,
    reservedNanoUsd: 975870000,
    chargedNanoUsd: 472500000,
    uncertain: 0,
  });
  expect(draws).toHaveLength(60);
  expect(new Set(send.mock.calls.map(([, init]) => init?.signal)).size).toBe(80);
  const requests = draws.map((raw) => z.record(z.string(), z.json()).parse(JSON.parse(raw)));
  for (const [a, [model, effort]] of policies.entries()) {
    expect(result.variants[a]).toMatchObject({
      arm: names[a],
      model,
      effort,
      attempts: 15,
      valid: 15,
      chargedNanoUsd: a < 2 ? 11250000 : 225000000,
    });
    for (let i = 0; i < 60; i += 4) {
      const base = requests[Math.floor(i / 12) * 12];
      expect(requests.slice(i, i + 4)).toContainEqual({
        ...base,
        model,
        thinking: { type: "adaptive" },
        max_tokens: 2048,
        output_config: { ...z.record(z.string(), z.json()).parse(base?.output_config), effort },
      });
    }
  }
  expect(new Set(requests.map((body) => JSON.stringify(body.messages))).size).toBe(5);
});

it("checks the last count against the combined cap before any paid attempt", async () => {
  const { args, ledger } = setup(5);
  let count = 0;
  const send = vi.fn<typeof fetch>((url) => {
    expect(z.string().parse(url)).toMatch(/count_tokens$/);
    return Promise.resolve(Response.json({ input_tokens: ++count === 20 ? 10000 : 5000 }));
  });
  await expect(runCapture(args, key, send)).rejects.toThrow(/cap/);
  expect(send).toHaveBeenCalledTimes(20);
  expect(existsSync(ledger)).toBe(false);
});

it("accepts a smaller preselected pilot without reducing repetitions", async () => {
  const { args } = setup(1);
  const send = vi.fn<typeof fetch>((url) =>
    z.string().parse(url).endsWith("/count_tokens")
      ? Promise.resolve(Response.json({ input_tokens: 5000 }))
      : Promise.reject(new TypeError("synthetic transport")),
  );
  const result = await runCapture(args, key, send);
  expect(result.accounting).toMatchObject({
    attempts: 12,
    reservedNanoUsd: 195174000,
    chargedNanoUsd: 195174000,
    uncertain: 12,
  });
  expect(result.variants.map((v) => v.transport)).toEqual([3, 3, 3, 3]);
});

it.each([
  [6, false],
  [2, true],
] as const)(
  "rejects oversized or partly ineligible pilots before counts, size %i",
  async (size, omit) => {
    const { args, ledger } = setup(size, omit);
    const send = vi.fn<typeof fetch>();
    await expect(runCapture(args, key, send)).rejects.toThrow(/eligible/);
    expect(send).not.toHaveBeenCalled();
    expect(existsSync(ledger)).toBe(false);
  },
);

it("prevents standard requests from borrowing the pilot ceiling or overriding the matched design", async () => {
  const { args, manifest, root } = setup(1);
  const send = vi.fn<typeof fetch>();
  const standard = [
    "--live",
    ...args.slice(1, 4),
    "--arms",
    "deployed,rubric",
    "--draws",
    "3",
    "--max-usd",
    "0.10",
  ];
  for (const attempt of [
    args.with(-1, "1.01"),
    args.with(-1, "0.10"),
    args.concat("--draws", "1"),
    args.concat("--arms", "sonnet"),
    standard.with(-1, "1.00"),
    standard.with(5, "adaptiveMedium"),
    standard.with(0, "--adaptive-pilot"),
  ])
    await expect(runCapture(attempt, key, send)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  const provider = {
    count: vi.fn(() => Promise.resolve(5000)),
    generate: vi.fn(() => Promise.resolve({})),
  };
  for (const settings of [
    { arms: ["deployed"], draws: 3, capNanoUsd: 1_000_000_000 },
    { mode: "adaptive-pilot", arms: ["deployed"], draws: 3, capNanoUsd: 1_000_000_000 },
    { mode: "adaptive-pilot", arms: names, draws: 1, capNanoUsd: 1_000_000_000 },
    { mode: "adaptive-pilot", capNanoUsd: 1_000_000_001 },
  ])
    await expect(capture(manifest, settings, join(root, "unused"), provider)).rejects.toThrow();
  expect(provider.count).not.toHaveBeenCalled();
});

it.each(["sonnet", "deployed,sonnetMedium"])(
  "keeps %s out of standard paid invocations",
  async (arms) => {
    const { args } = setup(1);
    const send = vi.fn<typeof fetch>();
    const standard = [
      "--live",
      ...args.slice(1, 4),
      "--arms",
      arms,
      "--draws",
      "1",
      "--max-usd",
      "0.10",
    ];
    await expect(runCapture(standard, key, send)).rejects.toThrow(/pilot/);
    expect(send).not.toHaveBeenCalled();
  },
);

it("rejects repeated aliases before counting tokens or reserving adaptive draws", async () => {
  const { args, ledger } = setup(1);
  const file = args[1];
  if (!file) throw Error("Missing pilot fixture");
  const source = sample();
  const aliases = Array.from({ length: 5 }, (_, i) => ({
    ...source,
    caseId: 100 + i,
    publishedAt: source.cutoff + i,
    stale: i ? [1 + i * 100] : [],
    candidates: source.candidates.map((c) => ({ ...c, id: c.id + i * 100 })),
  }));
  writeFileSync(file, JSON.stringify(freeze(aliases)));
  const send = vi.fn<typeof fetch>();
  await expect(runCapture(args, key, send)).rejects.toThrow(/distinct/);
  expect(send).not.toHaveBeenCalled();
  expect(existsSync(ledger)).toBe(false);
});

it("refuses contradictory simultaneous publications before token counting", async () => {
  const first = sample();
  const changed = { ...first, caseId: 2, context: { "Tag: Quiet": -4 } };
  const send = vi.fn<typeof fetch>().mockRejectedValue(new Error("Unexpected transport"));
  for (const cases of [
    [first, changed],
    [changed, first],
  ]) {
    const { args, ledger } = setup(1);
    const file = args[1];
    if (!file) throw Error("Missing pilot fixture");
    writeFileSync(file, JSON.stringify(freeze(cases)));
    await expect(runCapture(args, key, send)).rejects.toThrow(/publication time/);
    expect(send).not.toHaveBeenCalled();
    expect(existsSync(ledger)).toBe(false);
  }
});

it("refuses a release remapped between pilot cases before counting tokens or reserving draws", async () => {
  const first = sample();
  const remapped = {
    ...first,
    caseId: 2,
    publishedAt: first.cutoff + 1,
    candidates: first.candidates.map((c) => (c.id === 1 ? { ...c, tmdbId: 901 } : c)),
  };
  const send = vi.fn<typeof fetch>().mockRejectedValue(new Error("Unexpected transport"));
  for (const cases of [
    [first, remapped],
    [remapped, first],
  ]) {
    const { args, ledger } = setup(1);
    const file = args[1];
    if (!file) throw Error("Missing pilot fixture");
    writeFileSync(file, JSON.stringify(freeze(cases)));
    await expect(runCapture(args, key, send)).rejects.toThrow(/Conflicting/);
    expect(send).not.toHaveBeenCalled();
    expect(existsSync(ledger)).toBe(false);
  }
});
