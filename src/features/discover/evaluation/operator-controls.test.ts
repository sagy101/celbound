import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { runOrderPilot } from "../../../../scripts/order-pilot";
import { runCapture, runStoryPilot } from "../../../../scripts/paid-comparison";
import { freeze } from "./snapshot";
import { sample } from "./synthetic";

function study() {
  const root = mkdtempSync(join(tmpdir(), "operator-controls-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  return { root, out: join(root, "run") };
}

const pilots = [
  { mode: "--stories-pilot", run: runStoryPilot, counts: 56, attempts: 112, amount: 20_652_800 },
  { mode: "--order-pilot", run: runOrderPilot, counts: 72, attempts: 72, amount: 45_532_800 },
  { mode: "--tradeoff-pilot", run: runOrderPilot, counts: 64, attempts: 64, amount: 40_473_600 },
];

it.each([
  ...pilots,
  { mode: "--live", run: runCapture, counts: 1, attempts: 2, amount: 368_800 },
  { mode: "--adaptive-pilot", run: runCapture, counts: 4, attempts: 12, amount: 136_130_400 },
])(
  "persists $mode's complete reservation before a refused study hold",
  async ({ mode, run, counts, attempts, amount }) => {
    const { root, out } = study();
    const args = [mode];
    if (run === runCapture) {
      const source = join(root, "input.json");
      writeFileSync(source, JSON.stringify(freeze([sample()])), { mode: 0o600 });
      args.push(source);
    }
    args.push("--out", out);
    if (mode === "--live") args.push("--arms", "deployed", "--draws", "2");
    args.push("--max-usd", mode === "--adaptive-pilot" ? "1.00" : "0.10");
    const send = vi.fn<typeof fetch>((url, init) => {
      expect(url).toBe("https://api.anthropic.com/v1/messages/count_tokens");
      expect(new Headers(init?.headers).get("x-api-key")).toBe("fictional");
      return Promise.resolve(Response.json({ input_tokens: 500 }));
    });
    const hold = vi.fn((directory: string, maximum: number) => {
      expect(send).toHaveBeenCalledTimes(counts);
      const file = join(directory, "reservation.json");
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
        attempts,
        reservedNanoUsd: maximum,
      });
      throw Error("Study exhausted");
    });
    await expect(run(args, " fictional ", send, hold)).rejects.toThrow("Study exhausted");
    expect(hold).toHaveBeenCalledExactlyOnceWith(out, amount);
    expect(readdirSync(out)).toEqual(["reservation.json"]);
  },
);

it.each(pilots)("rejects foreign options before opening a $mode run", async ({ mode, run }) => {
  const { root, out } = study();
  const args = [mode, "--out", out, "--max-usd", "0.10"];
  const send = vi.fn<typeof fetch>();
  const hold = vi.fn();
  const other = mode === "--stories-pilot" ? "--order-pilot" : "--stories-pilot";
  for (const invalid of [args.with(0, other), args.with(-1, "1.00"), args.concat("extra")])
    await expect(run(invalid, "fictional", send, hold)).rejects.toThrow();
  await expect(run(args, " ", send, hold)).rejects.toThrow(/Claude_API_KEY/);
  expect(readdirSync(root)).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  expect(hold).not.toHaveBeenCalled();
});

it.each(pilots)(
  "keeps the $mode journal when the first checkpoint or the final summary collides",
  async ({ mode, run, counts, attempts }) => {
    for (const [file, draws] of [
      ["partial.jsonl", 1],
      ["summary.json", attempts],
    ] as const) {
      const { out } = study();
      const args = [mode, "--out", out, "--max-usd", "0.10"];
      const send = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ input_tokens: 500 })));
      const hold = () => {
        writeFileSync(join(out, file), "prior\n", { mode: 0o600 });
      };
      await expect(run(args, "fictional", send, hold)).rejects.toMatchObject({ code: "EEXIST" });
      expect(send).toHaveBeenCalledTimes(counts + draws);
      expect(readFileSync(join(out, file), "utf8")).toBe("prior\n");
      const journal = readFileSync(join(out, "partial.jsonl"), "utf8");
      expect(journal.trim().split("\n")).toHaveLength(draws);
    }
  },
);
