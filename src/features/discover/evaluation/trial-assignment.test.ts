import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { assign, verifyAssignment, syntheticCalendar } from "./trial-assignment";
import { trial } from "./trial";

function run(...args: string[]) {
  return spawnSync(
    process.execPath,
    ["node_modules/jiti/lib/jiti-cli.mjs", "scripts/eval-discover.ts", ...args],
    { timeout: 10000, encoding: "utf8", env: { LC_ALL: "en_US.UTF-8" } },
  );
}

it("freezes a fictional schedule once, validates it in another process and never prints assignments", () => {
  const dir = mkdtempSync(join(tmpdir(), "synthetic-calendar-"));
  try {
    const path = join(dir, "schedule.json");
    const first = run("--assign-synthetic", path);
    expect(first.status, first.stderr).toBe(0);
    expect(JSON.parse(first.stdout)).toMatchObject({
      version: 1,
      source: "synthetic",
      study: "assignment",
      apiCalls: 0,
      costUsd: 0,
      pairs: 24,
      local: 24,
      claude: 24,
      skipped: 2,
    });
    expect(first.stdout).not.toMatch(/issue|seed|publishedAt|assigned|synthetic-calendar-/);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const original = readFileSync(path, "utf8");
    expect(run("--assign-synthetic", path).status).toBe(1);
    const replay = run("--verify-assignment-synthetic", path);
    expect(replay.status, replay.stderr).toBe(0);
    expect(replay.stdout).toBe(first.stdout);
    expect(readFileSync(path, "utf8")).toBe(original);
    writeFileSync(path, original.replace('"assigned":"local"', '"assigned":"claude"'));
    const changed = run("--verify-assignment-synthetic", path);
    expect(changed.status).toBe(1);
    expect(changed.stdout).toBe("");
    expect(changed.stderr).not.toContain(dir);
    writeFileSync(join(dir, ".git"), "gitdir: ../worktrees/test");
    const inside = join(dir, "inside.json");
    expect(run("--assign-synthetic", inside).status).toBe(1);
    expect(existsSync(inside)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

it("requires the same supplied calendar every time, even for a single pair", () => {
  const dir = mkdtempSync(join(tmpdir(), "synthetic-pair-"));
  try {
    const input = syntheticCalendar();
    input.editions = input.editions.slice(0, 3);
    const calendar = join(dir, "input.json");
    const schedule = join(dir, "saved.json");
    writeFileSync(calendar, JSON.stringify(input));
    const first = run("--assign-synthetic", calendar, schedule);
    expect(first.status, first.stderr).toBe(0);
    expect(JSON.parse(first.stdout)).toMatchObject({ pairs: 1, local: 1, claude: 1, skipped: 1 });
    expect(first.stdout).not.toMatch(/localFirst|claudeFirst/);
    const verify = () => run("--verify-assignment-synthetic", calendar, schedule);
    expect(verify().stdout).toBe(first.stdout);
    writeFileSync(calendar, JSON.stringify({ ...input, seed: "0".repeat(32) }));
    expect(verify().status).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

it("pairs consecutive eligible editions before any views and survives shuffled device lookups", () => {
  const input = syntheticCalendar();
  const schedule = assign(input);
  const eligible = input.editions.filter((e) => e.eligible);
  expect(schedule.seed).toBe(input.seed);
  expect(schedule.pairs.flat().map(({ issue }) => issue)).toEqual(eligible.map((e) => e.issue));
  expect(schedule.pairs.flat().map(({ publishedAt }) => publishedAt)).toEqual(
    eligible.map((e) => e.publishedAt),
  );
  for (const pair of schedule.pairs) {
    expect(pair.map((e) => e.assigned).sort()).toEqual(["claude", "local"]);
  }
  const order = schedule.pairs.map(([first]) => first.assigned);
  expect(new Set(order).size).toBe(2);
  const changed = assign({ ...input, seed: "f".repeat(32) });
  expect(changed.pairs.map(([first]) => first.assigned)).not.toEqual(order);
  const reloaded = verifyAssignment(input, structuredClone(schedule));
  const byIssue = new Map(
    reloaded.pairs
      .flat()
      .toReversed()
      .map((e) => [e.issue, e.assigned]),
  );
  // Archived V1 decisions must survive future changes, even in a different lookup order.
  expect(byIssue.get(900009)).toBe("claude");
  expect(byIssue.get(900001)).toBe("claude");
  expect(byIssue.get(900004)).toBe("local");
  expect(byIssue.get(900002)).toBeUndefined();
  expect(byIssue.get(900001)).toBe("claude");
  // Serving a fallback never rewrites the randomized arm.
  const pairs = schedule.pairs.map((pair) =>
    pair.map((e) => ({
      ...e,
      served: "local",
      fallback: e.assigned === "claude" ? "unavailable" : null,
      views: [],
    })),
  );
  expect(
    trial({ version: 1, source: "synthetic", asOf: Date.UTC(2040, 0, 1), pairs, outcomes: [] })
      .coverage,
  ).toMatchObject({ pairs: 24, titles: 0 });
});

it("rejects even a balanced swap and changes to predeclared information, including skipped editions", () => {
  const input = syntheticCalendar();
  const saved = assign(input);
  const swapped = structuredClone(saved);
  const first = swapped.pairs[0];
  if (!first) throw Error("Missing fictional pair");
  const [a, b] = first;
  [a.assigned, b.assigned] = [b.assigned, a.assigned];
  expect(() => verifyAssignment(input, swapped)).toThrow();
  expect(() => verifyAssignment(input, { ...saved, seed: "0".repeat(32) })).toThrow();
  expect(() => verifyAssignment({ ...input, policyHash: "0".repeat(64) }, saved)).toThrow();
  const skipped = input.editions.find((e) => !e.eligible);
  if (!skipped) throw Error("Missing skipped edition");
  skipped.snapshot = "0".repeat(64);
  expect(() => verifyAssignment(input, saved)).toThrow();
});

it("rejects partial pairs, duplicate or unordered editions, and non-synthetic or post-outcome data", () => {
  const input = syntheticCalendar();
  const eligible = input.editions.filter((e) => e.eligible);
  const [a, b] = eligible;
  for (const invalid of [
    { ...input, source: "live" },
    { ...input, outcomes: [] },
    { ...input, seed: "" },
    { ...input, editions: eligible.slice(1) },
    { ...input, editions: input.editions.filter((e) => !e.eligible) },
    { ...input, editions: [a, { ...b, issue: a?.issue }] },
    { ...input, editions: [b, a] },
    { ...input, editions: [a, { ...b, publishedAt: a?.publishedAt }] },
    { ...input, editions: [a, { ...b, served: "local" }] },
  ])
    expect(() => assign(invalid)).toThrow();
});

it("scores the verified ordered schedule only, keeping a fallback in the assigned arm", () => {
  const dir = mkdtempSync(join(tmpdir(), "synthetic-attribution-"));
  try {
    const input = syntheticCalendar();
    input.editions = input.editions.slice(0, 3);
    const calendar = join(dir, "input.json");
    const schedule = join(dir, "saved.json");
    const outcomes = join(dir, "results.json");
    writeFileSync(calendar, JSON.stringify(input));
    expect(run("--assign-synthetic", calendar, schedule).status).toBe(0);
    const pair = assign(input).pairs.flat();
    const score = (rows: typeof pair) => {
      const views = rows.map((e) => ({
        ...e,
        served: "local",
        fallback: e.assigned === "local" ? null : "unavailable",
        views: [],
      }));
      writeFileSync(
        outcomes,
        JSON.stringify({
          version: 1,
          source: "synthetic",
          asOf: Date.UTC(2040, 0, 1),
          pairs: [views],
          outcomes: [],
        }),
      );
      return run("--trial-synthetic", outcomes, calendar, schedule);
    };
    const ok = score(pair);
    expect(ok.status, ok.stderr).toBe(0);
    expect(JSON.parse(ok.stdout)).toMatchObject({
      assignmentVerified: true,
      coverage: { pairs: 1 },
    });
    for (const rows of [
      pair.toReversed(),
      pair.map((e) => ({
        ...e,
        assigned: e.assigned === "claude" ? ("local" as const) : ("claude" as const),
      })),
      pair.map((e) => ({ ...e, issue: e.issue + 1 })),
      pair.map((e) => ({ ...e, publishedAt: e.publishedAt + 1 })),
    ]) {
      const invalid = score(rows);
      expect(invalid.status).toBe(1);
      expect(invalid.stdout).toBe("");
      expect(invalid.stderr).not.toMatch(/issue|seed|synthetic-attribution/);
    }
    writeFileSync(schedule, "{}");
    expect(score(pair).status).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
