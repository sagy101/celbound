import { spawnSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { freeze, readFrozen } from "./snapshot";
import { sample } from "./synthetic";

function setup() {
  const root = mkdtempSync(join(tmpdir(), "pilot-before-labels-"));
  onTestFinished(() => {
    rmSync(root, { force: true, recursive: true });
  });
  const output = join(root, "selected");
  const base = sample();
  const issues = Array.from({ length: 20 }, (_, i) => ({
    ...base,
    caseId: 8430 - i,
    cutoff: base.cutoff + i * 43200000,
    context: { "Tag: Quiet": 4 },
    events: [],
    candidates: base.candidates.map((item) => ({
      ...item,
      id: item.id + i * 100,
      tmdbId: item.id + i * 100,
    })),
  }));
  function file(i: number, change = 0) {
    const issue = issues[i];
    if (!issue) throw Error("Missing pilot fixture");
    const name = join(root, String(i) + ".json");
    writeFileSync(name, JSON.stringify(freeze([{ ...issue, caseId: issue.caseId + change }])), {
      mode: 0o600,
    });
    return name;
  }
  const paths = issues.map((_, i) => file(i));
  function run(...args: string[]) {
    const result = spawnSync(
      process.execPath,
      ["node_modules/jiti/lib/jiti-cli.mjs", "scripts/eval-discover.ts", ...args],
      { env: {}, timeout: 10000, encoding: "utf8" },
    );
    expect(result.stdout + result.stderr).not.toMatch(
      /pilot-before-labels|Quiet|8430|[0-9a-f]{64}/,
    );
    return result;
  }
  return { issues, root, paths, output, file, run };
}

it("diagnoses incomplete editions without asking for outcomes or revealing ballots", () => {
  const { run, paths } = setup();
  const report = run("--pilot-readiness", ...paths.slice(0, 3).toReversed());
  expect(run("--pilot-readiness", paths[0] ?? "", "", ...paths.slice(1)).status).toBe(1);
  expect(report.status, report.stderr).toBe(0);
  expect(JSON.parse(report.stdout)).toMatchObject({
    included: 3,
    remaining: 17,
    distinctDeployedRequests: 1,
    startUpperBound: 3,
    groupsIfAllScoreIgnoringFamilies: 1,
    familyEvidence: "unverified",
  });
});

it.each(["manifest.json", "selection.json"])(
  "refuses a second hard link to the adaptive sample %s",
  (name) => {
    const { output, root, run, paths } = setup();
    expect(run("--adaptive-sample", output, ...paths).status).toBe(0);
    const alias = join(root, "alias");
    linkSync(join(output, name), alias);
    const verify = () => run("--verify-adaptive-sample", output, ...paths);
    expect(verify().status).toBe(1);
    rmSync(alias);
    expect(verify().status).toBe(0);
  },
);

it("binds the first five distinct editions to all twenty before labels, independent of file order", () => {
  const { output, run, paths, issues, file } = setup();
  const result = run("--adaptive-sample", output, ...paths.toReversed(), ...paths.slice(0, 1));
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ included: 20, selected: 5 });
  const manifest = join(output, "manifest.json");
  const selection = join(output, "selection.json");
  expect(statSync(output).mode & 0o777).toBe(0o700);
  for (const name of [manifest, selection]) expect(statSync(name).mode & 0o777).toBe(0o600);
  const first = freeze(issues.slice(0, 5));
  expect(readFrozen(readFileSync(manifest, "utf8"))).toEqual(first);
  expect(JSON.parse(readFileSync(selection, "utf8"))).toEqual({
    rule: "first-five-v1",
    development: freeze(issues).sha256,
    sample: first.sha256,
  });
  const verify = () => run("--verify-adaptive-sample", output, ...paths);
  expect(verify().status).toBe(0);
  for (const name of [manifest, selection]) {
    const original = name + ".original";
    renameSync(name, original);
    symlinkSync(original, name);
    expect(verify().status).toBe(1);
    rmSync(name);
    renameSync(original, name);
  }
  file(19, 300);
  expect(verify().status).toBe(1);
  file(19);
  writeFileSync(manifest, JSON.stringify(freeze(issues.slice(1, 6))));
  expect(verify().status).toBe(1);
  writeFileSync(manifest, JSON.stringify(first));
  writeFileSync(selection, "{}");
  expect(verify().status).toBe(1);
  expect(run("--adaptive-sample", output, ...paths).status).toBe(1);
  expect(readFileSync(selection, "utf8")).toBe("{}");
}, 20000);

it("refuses an incomplete or contaminated development export before creating any files", () => {
  const { root, output, run, paths } = setup();
  const labels = join(root, "labels.json");
  writeFileSync(labels, JSON.stringify({ outcomes: [] }), { mode: 0o600 });
  for (const inputs of [paths.slice(1), [...paths, labels]]) {
    const refused = run("--adaptive-sample", output, ...inputs);
    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(existsSync(output)).toBe(false);
  }
});
