import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import type { Provider } from "./budget";
import { capture } from "./compare";
import { freeze } from "./snapshot";
import { sample } from "./synthetic";

const manifest = freeze([sample()]);
const settings = { arms: ["deployed"], draws: 2, capNanoUsd: 100_000_000 };
const model = "claude-haiku-5-5";
const usage = { input_tokens: 3000, output_tokens: 100 };
const response = {
  model,
  usage,
  stop_reason: "end_turn",
  content: [{ type: "text", text: '{"order":[1,2,3,4,5,6,7,8,9,10,11,12]}' }],
};

function run(first: object) {
  const dir = mkdtempSync(join(tmpdir(), "billing-check-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const ledger = join(dir, "reservation.json");
  const generate = vi
    .fn<Provider["generate"]>()
    .mockResolvedValueOnce(first)
    .mockResolvedValue(response);
  const pending = capture(manifest, settings, ledger, {
    count: () => Promise.resolve(3000),
    generate,
  });
  return { ledger, generate, pending };
}

it.each([
  ["wrong model without usage", { model: "claude-sonnet-5-5" }],
  ["excess input without output", { model, usage: { input_tokens: 120000 } }],
  ["excess output without model or input", { usage: { output_tokens: 257 } }],
  [
    "cache read with zero input",
    { model, usage: { input_tokens: 0, cache_read_input_tokens: 3000 } },
  ],
  ["cache write without model", { usage: { cache_creation_input_tokens: 1 } }],
  [
    "five-minute cache write despite zero aggregate",
    {
      ...response,
      usage: {
        ...usage,
        cache_creation_input_tokens: 0,
        cache_creation: { ephemeral_5m_input_tokens: 1 },
      },
    },
  ],
  [
    "one-hour cache write despite missing aggregate",
    {
      ...response,
      usage: { ...usage, cache_creation: { ephemeral_1h_input_tokens: 1 } },
    },
  ],
  [
    "zero output count with a nonempty answer",
    { ...response, usage: { ...usage, output_tokens: 0 } },
  ],
  [
    "malformed block before text",
    { ...response, content: [null, ...response.content], usage: { ...usage, output_tokens: 0 } },
  ],
  [
    "thinking with no generated tokens",
    {
      ...response,
      content: [{ type: "thinking", thinking: "synthetic" }],
      usage: { ...usage, output_tokens: 0 },
    },
  ],
  [
    "redacted answer with no generated tokens",
    {
      ...response,
      content: [{ type: "redacted_thinking", data: "synthetic" }],
      usage: { ...usage, output_tokens: 0 },
    },
  ],
])("stops before another draw on %s", async (_reason, first) => {
  const { ledger, generate, pending } = run(first);
  await expect(pending).rejects.toThrow(/reservation/);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(readFileSync(ledger, "utf8")).toContain('"reservedNanoUsd":856000');
});

it.each([
  {},
  { model },
  { usage },
  { model, usage: { input_tokens: 3000 } },
  { model, usage: { output_tokens: 100 } },
  { model, usage: null },
  { model, usage: { ...usage, cache_read_input_tokens: null } },
  { model, usage: { ...usage, cache_creation_input_tokens: null } },
])("retains the full draw reservation for missing billing evidence %#", async (first) => {
  const { pending } = run(first);
  const session = await pending;
  expect(session.accounting).toMatchObject({ attempts: 2, chargedNanoUsd: 778000, uncertain: 1 });
  expect(session.variants[0]?.recorded.rows[0]?.draws[0]).toEqual({ failure: "invalid" });
});

it("reconciles an explicit zero cache breakdown normally", async () => {
  const { pending } = run({
    ...response,
    usage: {
      ...usage,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 },
    },
  });
  const session = await pending;
  expect(session.accounting).toMatchObject({ attempts: 2, chargedNanoUsd: 700000, uncertain: 0 });
});
