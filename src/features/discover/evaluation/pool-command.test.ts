import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { z } from "zod";
import { runCapture } from "../../../../scripts/paid-comparison";
import { readFrozen } from "./snapshot";

function command(...args: string[]) {
  return spawnSync(
    process.execPath,
    ["node_modules/jiti/lib/jiti-cli.mjs", "scripts/eval-discover.ts", ...args],
    { encoding: "utf8", timeout: 15000 },
  );
}

function setup() {
  const root = mkdtempSync(join(tmpdir(), "fictional-pools-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const source = join(root, "input.json");
  const first = command("--pool-screen", source);
  expect(first.status, first.stderr).toBe(0);
  return { root, source, first };
}

it("freezes identical fictional ballots without offline labels and never overwrites an existing file", () => {
  const { source, root, first } = setup();
  const other = join(root, "second.json");
  const manifest = readFrozen(readFileSync(source, "utf8"));
  expect(manifest.cases).toHaveLength(12);
  expect(statSync(source).mode & 0o777).toBe(0o600);
  expect(first.stdout).toContain(manifest.sha256);
  expect(command("--pool-screen", other).stdout).toBe(first.stdout);
  expect(readFileSync(other, "utf8")).toBe(readFileSync(source, "utf8"));
  const duplicate = command("--pool-screen", source);
  expect(duplicate.status).toBe(1);
  expect(duplicate.stderr).not.toContain(root);
}, 20000);

it("rebuilds the two policies offline with raw positions, local fallbacks and visible ranks per case", async () => {
  const { source, root } = setup();
  const { slots } = readFrozen(readFileSync(source, "utf8"));
  const out = join(root, "comparison");
  let calls = 0;
  const send: typeof fetch = (url, init) => {
    const endpoint = url instanceof Request ? url.url : url.toString();
    if (endpoint.endsWith("/count_tokens"))
      return Promise.resolve(Response.json({ input_tokens: 3000 }));
    const body = z
      .object({ messages: z.tuple([z.object({ content: z.string() })]) })
      .parse(JSON.parse(z.string().parse(init?.body)));
    const input = z
      .object({ candidates: z.array(z.object({ slot: z.number() })) })
      .parse(JSON.parse(body.messages[0].content));
    const order = calls++ === 0 ? [] : input.candidates.map((c) => c.slot).reverse();
    return Promise.resolve(
      Response.json({
        model: "claude-haiku-5-5",
        usage: { input_tokens: 3000, output_tokens: 100 },
        content: [{ type: "text", text: JSON.stringify({ order }) }],
        stop_reason: "end_turn",
      }),
    );
  };
  const args = [
    "--live",
    source,
    "--out",
    out,
    "--arms",
    "deployed,adaptive",
    "--draws",
    "3",
    "--max-usd",
    "0.10",
  ];
  await runCapture(args, "fictional", send);
  expect(calls).toBe(72);
  const replay = command("--verify-pool-screen", out);
  expect(replay.status, replay.stderr).toBe(0);
  const result = z
    .object({
      scope: z.literal("fictional"),
      apiCalls: z.literal(0),
      costUsd: z.literal(0),
      verdict: z.literal("inconclusive"),
      rows: z.array(
        z.object({
          slot: z.number().positive(),
          local: z.number(),
          deployed: z.array(
            z.object({
              raw: z.number().nullable(),
              rank: z.number(),
              failure: z.string().nullable(),
            }),
          ),
          adaptive: z.array(z.object({ raw: z.number().nullable() })),
        }),
      ),
      incumbent: z.object({ fallbacks: z.number() }),
    })
    .parse(JSON.parse(replay.stdout));
  expect(result.incumbent.fallbacks).toBe(1);
  expect(result.rows).toHaveLength(12);
  const first = result.rows[0];
  expect(first?.deployed[0]).toEqual({ raw: null, rank: first?.local, failure: "invalid" });
  for (const [i, row] of result.rows.entries()) {
    const choices = slots[i];
    if (!choices) throw Error("Missing ballot");
    const reversed = choices.length - row.slot + 1;
    expect(row.adaptive.map((d) => d.raw)).toEqual([reversed, reversed, reversed]);
  }
  const short = join(root, "short");
  await runCapture(
    args.map((a) => (a === out ? short : a === "3" ? "1" : a)),
    "fictional",
    send,
  );
  expect(command("--verify-pool-screen", short).status).toBe(1);
}, 20000);

it("compares rival swaps offline without reading caller input", () => {
  const result = command("--rival-swaps");
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    scope: "fictional",
    apiCalls: 0,
    costUsd: 0,
    comparisons: 306,
    signed: { changedSets: 254 },
    canonical: { changedOrder: 0 },
  });
  const unexpected = command("--rival-swaps", "private-path");
  expect(unexpected.status).toBe(1);
  expect(unexpected.stderr).not.toContain("private-path");
}, 20000);

it("rejects an incomplete order replay without revealing supplied inputs", () => {
  const result = command("--order-stability", "private-path", "private-digest");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Cannot verify the fictional order study");
  expect(result.stderr).not.toMatch(/private-path|private-digest/);
});
