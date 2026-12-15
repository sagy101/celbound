import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { freeze, readFrozen, type Snapshot } from "./snapshot";
import { sample } from "./synthetic";
import { pilot } from "./pilot";

function issue(n: number): Snapshot {
  const first = sample();
  return {
    ...first,
    caseId: 9600 - n,
    cutoff: first.cutoff + n,
    events: [],
    context: { "Tag: Quiet": 4 },
    candidates: first.candidates.map((c) => ({ ...c, id: c.id + n * 100, tmdbId: c.id + n * 100 })),
  };
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "private-pilot-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  let sequence = 0;
  function file(...cases: Snapshot[]) {
    const path = join(root, String(++sequence) + ".json");
    writeFileSync(path, JSON.stringify(freeze(cases)), { mode: 0o600 });
    return path;
  }
  function run(...args: string[]) {
    return spawnSync(
      process.execPath,
      ["node_modules/jiti/lib/jiti-cli.mjs", "scripts/eval-discover.ts", "--pilot", ...args],
      { encoding: "utf8", timeout: 10000, env: {} },
    );
  }
  function reject(output: string, ...inputs: string[]) {
    const failure = run(output, ...inputs);
    expect(failure.status).toBe(1);
    expect(failure.stdout).toBe("");
    expect(failure.stderr).not.toMatch(/private-pilot-|Quiet|caseId|9600/);
    expect(existsSync(output)).toBe(false);
  }
  return { root, output: join(root, "pilot.json"), run, reject, file };
}

it("freezes the first twenty distinct eligible editions regardless of input order", () => {
  const { root, output, file, run } = fixture();
  const cases = Array.from({ length: 21 }, (_, i) => issue(i));
  const paths = cases.map((s) => file(s));
  paths.push(
    file({ ...issue(0), cutoff: issue(22).cutoff }),
    file({ ...issue(20), cutoff: issue(23).cutoff }),
    file({ ...issue(0), context: {} }),
    file({ ...issue(0), candidates: issue(0).candidates.slice(0, 1) }),
  );
  const result = run(output, ...paths.toReversed());
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({
    raw: 25,
    duplicate: 2,
    ineligible: 2,
    included: 20,
    deferred: 1,
  });
  expect(result.stderr).toBe("");
  const contents = readFileSync(output, "utf8");
  expect(readFrozen(contents)).toEqual(freeze(cases.slice(0, 20)));
  expect(statSync(output).mode & 0o777).toBe(0o600);
  const repeat = join(root, "repeat");
  expect(run(repeat, ...paths).stdout).toBe(result.stdout);
  expect(readFileSync(repeat, "utf8")).toBe(contents);
  expect(run(output, file(issue(9))).status).toBe(1);
  expect(readFileSync(output, "utf8")).toBe(contents);
});

it("distinguishes changed preferences and reordered canonical slots from repeat aliases", () => {
  const { output, file, run } = fixture();
  const first = issue(0);
  const alias = {
    ...first,
    caseId: 9700,
    candidates: first.candidates.map((c) => ({ ...c, id: c.id + 100 })),
  };
  const reordered = {
    ...issue(1),
    candidates: first.candidates.map((c) => ({ ...c, id: 13 - c.id, tmdbId: 13 - c.id })),
  };
  const changed = { ...issue(2), candidates: first.candidates, context: { "Tag: Quiet": 12 } };
  const result = run(output, file(alias), file(changed), file(first), file(reordered));
  expect(result.status, result.stderr).toBe(0);
  expect(readFrozen(readFileSync(output, "utf8"))).toEqual(freeze([first, reordered, changed]));
});

it("rejects ambiguous chronology, repeated retained IDs, drift and multiple-case inputs", () => {
  const { output, file, reject } = fixture();
  const first = file(issue(0));
  reject(output, first, file({ ...issue(1), cutoff: issue(0).cutoff }));
  reject(output, first, file({ ...issue(1), caseId: issue(0).caseId }));
  reject(output, file(issue(0), issue(1)));
  reject(output, file({ ...issue(1), context: {} }));
  const bad = file(issue(2));
  writeFileSync(bad, JSON.stringify({ ...freeze([issue(2)]), sha256: "0".repeat(64) }));
  reject(output, first, bad);
  writeFileSync(bad, JSON.stringify({ ...freeze([issue(2)]), outcomes: [] }));
  reject(output, first, bad);
}, 30000);

it("does not assemble a pilot from a multiply linked source", () => {
  const { file, output, reject } = fixture();
  const source = file(issue(0));
  linkSync(source, source + ".alias");
  reject(output, source);
});

it("keeps source and output files private even through links to a worktree", () => {
  const { root, output, file, reject } = fixture();
  const external = file(issue(0));
  const repo = join(root, "checkout");
  mkdirSync(repo);
  writeFileSync(join(repo, ".git"), "gitdir: elsewhere");
  const inside = join(repo, "input");
  writeFileSync(inside, readFileSync(external), { mode: 0o600 });
  const link = join(root, "linked");
  symlinkSync(repo, link);
  reject(output, join(link, "input"));
  reject(join(link, "output"), external);
  chmodSync(external, 0o640);
  reject(output, external);
}, 30000);

it("keeps the first published copy when overlapping requests complete in reverse order", () => {
  const { output, file, run } = fixture();
  const s = issue(0);
  const held = { ...s, publishedAt: s.cutoff + 500, stale: [1] };
  const first = { ...s, caseId: 2001, cutoff: s.cutoff + 1, publishedAt: s.cutoff + 200 };
  const middle = { ...issue(2), publishedAt: s.cutoff + 300 };
  const result = run(output, file(held), file(middle), file(first));
  expect(result.status, result.stderr).toBe(0);
  expect(readFrozen(readFileSync(output, "utf8"))).toEqual(freeze([first, middle]));
});

it("rejects conflicting availability at a tied publication even when aliases share a ballot", async () => {
  const first = { ...issue(0), stale: [1] };
  const alias = {
    ...first,
    caseId: 9700,
    candidates: first.candidates.map((c) => ({ ...c, id: c.id + 100 })),
  };
  const assemble = (stale: number[], publishedAt = first.cutoff) =>
    pilot([freeze([{ ...alias, stale, publishedAt }]), freeze([first])]);

  expect((await assemble([101])).manifest).toEqual(freeze([first]));
  expect((await assemble([102], first.cutoff + 1)).manifest).toEqual(freeze([first]));
  await expect(assemble([102])).rejects.toThrow(/publication time/);
  await expect(assemble([])).rejects.toThrow(/publication time/);
});

it("checks simultaneous exclusions across the eligible pool beyond the model slots", async () => {
  const first = issue(0);
  const extra = issue(1).candidates;
  const more = issue(2).candidates;
  const full = { ...first, candidates: [...first.candidates, ...extra, ...more] };
  const saved = freeze([full]);
  const outside = full.candidates.find((c) => !saved.slots[0]?.includes(c.id));
  if (!outside) throw Error("Expected a candidate outside the shortlist");
  const missing = freeze([{ ...full, caseId: 9700, stale: [outside.id] }]);
  await expect(pilot([saved, missing])).rejects.toThrow(/publication time/);
});

it("rejects conflicting mappings hidden by duplicate aliases even in an incomplete pilot", () => {
  const { output, file, reject } = fixture();
  const first = issue(0);
  const alias = {
    ...first,
    caseId: 9700,
    cutoff: first.cutoff + 1,
    candidates: first.candidates.map((c) => (c.id === 1 ? { ...c, id: 101 } : c)),
  };
  const remapped = {
    ...alias,
    caseId: 9701,
    cutoff: first.cutoff + 2,
    candidates: alias.candidates.map((c) => (c.id === 101 ? { ...c, tmdbId: 901 } : c)),
  };
  const inputs = [file(first), file(alias), file(remapped)];
  reject(output, ...inputs);
  reject(output, ...inputs.toReversed());
  // Without a twentieth edition, even a duplicate after the final distinct case counts.
  reject(
    output,
    file(first),
    file({ ...remapped, cutoff: alias.cutoff }),
    file({ ...alias, cutoff: remapped.cutoff }),
  );
});

it("checks all eligible aliases through publication of the twentieth distinct case only", async () => {
  const cases = Array.from({ length: 20 }, (_, i) => issue(i));
  const final = issue(19);
  const alias = {
    ...final,
    caseId: 9700,
    cutoff: issue(0).cutoff,
    publishedAt: final.cutoff,
    candidates: final.candidates.map((c) => (c.id === 1901 ? { ...c, id: 1 } : c)),
  };
  const assemble = (...extra: Snapshot[]) =>
    pilot([...extra, ...cases.toReversed()].map((s) => freeze([s])));
  await expect(assemble(alias)).rejects.toThrow(/Conflicting/);
  const later = { ...alias, publishedAt: final.cutoff + 1 };
  const deferred = { ...issue(20), candidates: later.candidates, context: { "Tag: Quiet": -3 } };
  const result = await assemble({ ...alias, context: {} }, later, deferred);
  expect(result.manifest).toEqual(freeze(cases));
  expect(result.counts).toEqual({
    raw: 23,
    included: 20,
    ineligible: 1,
    duplicate: 1,
    deferred: 1,
  });
});

it("rejects simultaneous genre limits hidden by an identical shortlist before deduplication", async () => {
  const first = issue(0);
  const changed = {
    ...first,
    caseId: 9700,
    candidates: first.candidates.map((c) => (c.id <= 3 ? { ...c, genres: ["Shared"] } : c)),
  };
  const original = freeze([first]);
  const modified = freeze([changed]);
  const originals = [original, modified];
  expect(original.slots).toEqual(modified.slots);
  for (const cases of [originals, originals.toReversed()])
    await expect(pilot(cases)).rejects.toThrow(/publication time/);
  const later = freeze([{ ...changed, publishedAt: first.cutoff + 1 }]);
  expect((await pilot([original, later])).counts).toMatchObject({ included: 1, duplicate: 1 });
});
