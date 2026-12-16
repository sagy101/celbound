import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { freeze } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

function run(mode: "--feedback" | "--trial-synthetic", ...args: string[]) {
  return spawnSync("pnpm", ["--silent", "eval:discover", mode, ...args], {
    encoding: "utf8",
    timeout: 10000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
  });
}

it("replays feedback with adjacent or explicit outcomes and no personal data", () => {
  const root = mkdtempSync(join(tmpdir(), "feedback-"));
  try {
    const file = join(root, "private-manifest.json");
    const outcomes = file + ".outcomes.json";
    const input = freeze([{ ...sample(), caseId: 7894321 }]);
    const data = sampleOutcomes(input);
    writeFileSync(file, JSON.stringify(input), { mode: 0o600 });
    writeFileSync(outcomes, JSON.stringify(data), { mode: 0o600 });
    const result = run("--feedback", file);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toEqual(run("--feedback", file, outcomes).stdout);
    expect(result.stdout + result.stderr).not.toMatch(
      /Quiet|7894321|caseId|tmdbId|cutoff|features|private-manifest/,
    );
    expect(JSON.parse(result.stdout)).toMatchObject({
      version: 1,
      source: "local",
      verdict: "inconclusive",
      apiCalls: 0,
      costUsd: 0,
      fixedProfile: {
        coverage: { baselineSnapshots: 1, laterSnapshots: 0 },
        updated: { count: 0 },
        fixed: { count: 0 },
        deltaMRR: null,
        deltaHitRate: null,
      },
      comparisons: [
        { withheld: "all", wins: 1, deltaMRR: 1 },
        { withheld: "manual", wins: 1, deltaMRR: 1 },
        { withheld: "vote", deltaMRR: null },
        { withheld: "dismiss", deltaMRR: null },
        { withheld: "add", deltaMRR: null },
        { withheld: "finished", deltaMRR: null },
        { withheld: "early_drop", deltaMRR: null },
      ],
    });
    writeFileSync(outcomes, JSON.stringify({ ...data, sha256: "0".repeat(64) }));
    const unpaired = run("--feedback", file);
    expect(unpaired.status).toBe(1);
    expect(unpaired.stdout).toBe("");
    expect(unpaired.stderr.trim()).toBe("Unpaired cases");
    const missing = run("--feedback", file, file + ".missing");
    expect(missing.status).toBe(1);
    expect(missing.stderr).not.toContain("private-manifest");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it("scores only synthetic trial receipts and never echoes private paths", () => {
  const root = mkdtempSync(join(tmpdir(), "private-trial-"));
  try {
    const file = join(root, "sample.json");
    const score = () => run("--trial-synthetic", file);
    const local = {
      issue: 1,
      publishedAt: 1,
      assigned: "local",
      served: "local",
      fallback: null,
      views: [],
    };
    const data = {
      version: 1,
      source: "synthetic",
      asOf: 2,
      pairs: [[local, { ...local, issue: 2, assigned: "claude", served: "claude" }]],
      outcomes: [],
    };
    writeFileSync(file, JSON.stringify(data));
    chmodSync(file, 0o644);
    const result = score();
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      study: "trial",
      coverage: { titles: 0 },
      verdict: "inconclusive",
      apiCalls: 0,
    });
    writeFileSync(file, JSON.stringify({ ...data, source: "production" }));
    expect(score().status).toBe(1);
    rmSync(file);
    const missing = score();
    expect(missing.status).toBe(1);
    expect(missing.stderr + missing.stdout).not.toContain(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it("reproduces the complete synthetic trial without external files", () => {
  const builtIn = run("--trial-synthetic");
  expect(builtIn.status).toBe(0);
  expect(builtIn.stdout).toBe(run("--trial-synthetic").stdout);
  expect(JSON.parse(builtIn.stdout)).toMatchObject({
    verdict: "inconclusive",
    apiCalls: 0,
    coverage: { pairs: 24 },
    assigned: {
      paired: {
        starts14: { matched: 22, excluded: 1, pending: 1 },
        continuation30: { matched: 10, excluded: 12, pending: 2 },
      },
    },
  });
});
