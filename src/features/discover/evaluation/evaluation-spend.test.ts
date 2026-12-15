import { z } from "zod";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";

function study() {
  const dir = mkdtempSync(join(tmpdir(), "private-cost-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const calls = join(dir, "calls");
  const ledger = join(dir, "budget.sqlite");
  const run = (args: string[], mode = "ok") => {
    const stub = `
      import { appendFileSync } from 'node:fs';
      globalThis.fetch = async url => {
        if (url.endsWith('/count_tokens')) {
          appendFileSync(process.env.EVENTS + '.count', 'c');
          return Response.json({ input_tokens: 500 });
        }
        appendFileSync(process.env.EVENTS, 'g');
        if (process.env.MODE==='interrupted') return new Response('',{status:429});
        if (process.env.MODE==='uncertain') throw new DOMException('timeout','TimeoutError');
        return Response.json({ model:'claude-haiku-5-5', usage:{ input_tokens:500,output_tokens:15 },
          stop_reason:'end_turn', content:[{ type:'text',text:'{"order":[1,2]}' }] });
      };
    `;
    return spawnSync(
      process.execPath,
      [
        "--import",
        "data:text/javascript," + encodeURIComponent(stub),
        "node_modules/jiti/lib/jiti-cli.mjs",
        "scripts/capture-discover.ts",
        ...args,
      ],
      {
        encoding: "utf8",
        timeout: 10000,
        env: {
          CELBOUND_EVAL_LEDGER: ledger,
          Claude_API_KEY: "fictional",
          EVENTS: calls,
          MODE: mode,
        },
      },
    );
  };
  function budget(command = "--budget-status") {
    const result = run([command]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).not.toContain(dir);
    return z.record(z.string(), z.int()).parse(JSON.parse(result.stdout));
  }
  const pilot = (name: string, mode?: string) =>
    run(["--stories-pilot", "--out", join(dir, name), "--max-usd", "0.10"], mode);
  return { budget, pilot, calls, ledger };
}

it("requires an initialized study before any billable generation", () => {
  const { pilot, calls, ledger } = study();
  const result = pilot("first");
  expect(result.status).toBe(1);
  expect(existsSync(ledger)).toBe(false);
  expect(existsSync(calls)).toBe(false);
  expect(existsSync(calls + ".count")).toBe(false);
  expect(result.stderr).not.toContain("private-cost-");
});

it("carries charged, uncertain and interrupted runs across fresh CLI processes", () => {
  const { budget, pilot, calls } = study();
  expect(budget("--init-budget")).toMatchObject({ remainingNanoUsd: 150_000_000_000, runs: 0 });
  expect(pilot("first").status).toBe(0);
  expect(budget()).toMatchObject({ heldNanoUsd: 0, chargedNanoUsd: 6_440_000, runs: 1 });
  expect(pilot("first").status).toBe(1);
  expect(pilot("next", "interrupted").status).toBe(1);
  expect(budget()).toMatchObject({ heldNanoUsd: 20_652_800, chargedNanoUsd: 6_440_000, runs: 2 });
  expect(pilot("third", "uncertain").status).toBe(0);
  expect(budget()).toMatchObject({
    heldNanoUsd: 41_305_600,
    chargedNanoUsd: 6_440_000,
    remainingNanoUsd: 149_952_254_400,
    runs: 3,
  });
  expect(readFileSync(calls, "utf8")).toHaveLength(225);
}, 20000);
