import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { updateProfile } from "../../../domain/taste/profile";
import { parseLineup } from "../../../integrations/anilist/client";
import fall from "../../../../tests/fixtures/discover/fall.json";
import { captureEdition } from "./edition-snapshot";
import { readFrozen } from "./snapshot";

const alias = 879001;
const first = { series: 1, alias: false };
const repeat = { series: 1, alias: true };
const remapped = { series: 2, alias: true };

interface Publication {
  series: number;
  alias: boolean;
  at?: number;
  cutoff?: number;
  stale?: boolean;
  alternate?: number;
}
async function assemble(publications: readonly Publication[], offBallot = false, fill = true) {
  const root = mkdtempSync(join(tmpdir(), "private-pilot-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const source = join(root, "originals");
  const copy = join(root, "export");
  for (const folder of [source, copy]) mkdirSync(folder, { mode: 0o700 });

  const template = parseLineup(fall).media[0];
  if (!template) throw Error("Missing media fixture");
  const weights = { "Tag: Quiet": 2 };
  // The repeat uses a different release ID for the same series. Only the remap
  // changes the series behind that ID. Fill all remaining distinct slots.
  const rest: Publication[] = Array.from({ length: 18 }, (_, i) => ({
    series: i + 3,
    alias: false,
  }));
  for (const [index, issue] of [...publications, ...(fill ? rest : [])].entries()) {
    const at = Date.UTC(2026, 0, 1) + (issue.at ?? index) * 43200000;
    const cutoff = issue.cutoff ?? at;
    const base = issue.series * 100;
    const catalog = Array.from({ length: offBallot ? 31 : 2 }, (_, i) => ({
      ...template,
      id: issue.alias && i === (offBallot ? 30 : 0) ? alias : base + i,
      quality: 95 - i,
      popularity: 990 - i,
      features: { "Tag: Quiet": 1 },
      genres: [String(i)],
    }));
    const ids = new Map(catalog.map(({ id }, i) => [id, { tmdbId: base + i, season: 1 }]));
    const all: (typeof template)[] = [...catalog];
    if (issue.alternate) {
      all.push({ ...template, id: issue.alternate });
      ids.set(issue.alternate, { tmdbId: base, season: 2 });
    }
    await captureEdition(source, {
      publishedAt: at + 1,
      profile: updateProfile(undefined, [], cutoff),
      catalog: all,
      mapping: ids,
      pool: catalog.map((anime) => ({ ...anime, recommendedBy: null })),
      context: weights,
      weights,
      reserved: new Set(),
      connections: new Map(),
      dismissed: new Set(),
      library: [],
      stale: issue.stale ? [base + 1] : [],
    });
  }

  // Only the documented export is available to the operator in another process.
  const paths = readdirSync(source)
    .filter((name) => /^case-.*\.json$/.test(name))
    .map((name) => {
      const from = join(source, name);
      const to = join(copy, name);
      expect(statSync(from).mode & 0o777).toBe(0o600);
      copyFileSync(from, to);
      return to;
    });
  const output = join(root, "pilot.json");
  return { output, result: exportPilot(output, paths), paths, root };
}

function exportPilot(output: string, paths: string[]) {
  const result = spawnSync(
    process.execPath,
    ["node_modules/jiti/lib/jiti-cli.mjs", "scripts/eval-discover.ts", "--pilot", output, ...paths],
    {
      encoding: "utf8",
      timeout: 10000,
      env: {},
    },
  );
  expect(result.stdout + result.stderr).not.toMatch(/private-pilot-|879001|Quiet|tmdbId|caseId/);
  return result;
}

it("uses the complete automated window for readiness, selection and verification", async () => {
  const { root, paths, output } = await assemble([first, { series: 2, alias: false }]);
  const selected = join(root, "adaptive");
  function run(mode: string, inputs: string[]) {
    const args = mode === "--pilot-readiness" ? inputs : [selected, ...inputs];
    return spawnSync(
      process.execPath,
      ["node_modules/jiti/lib/jiti-cli.mjs", "scripts/eval-discover.ts", mode, ...args],
      { encoding: "utf8", timeout: 10000, env: {} },
    );
  }
  const report = run("--pilot-readiness", paths);
  expect(report.status, report.stderr).toBe(0);
  expect(JSON.parse(report.stdout)).toMatchObject({ included: 20, remaining: 0 });
  expect(run("--adaptive-sample", paths).status).toBe(0);
  const sample = readFrozen(readFileSync(join(selected, "manifest.json"), "utf8"));
  expect(sample.cases).toEqual(readFrozen(readFileSync(output, "utf8")).cases.slice(0, 5));
  expect(run("--verify-adaptive-sample", paths.toReversed()).status).toBe(0);
  expect(run("--verify-adaptive-sample", paths.slice(1)).status).toBe(1);
  expect(run("--pilot-readiness", paths.slice(1)).status).toBe(1);
}, 20000);

it("prevents the assembled file from spoiling its own source directory", async () => {
  const { root, paths, result } = await assemble([first, { series: 2, alias: false }]);
  expect(result.status, result.stderr).toBe(0);
  const inside = join(root, "export", "pilot.json");
  expect(exportPilot(inside, paths).status).toBe(1);
  expect(existsSync(inside)).toBe(false);
  expect(exportPilot(join(root, "second.json"), paths).status).toBe(0);
});

it.each([false, true])(
  "accepts a harmless alias without replacing the original or costing a pilot slot (off ballot %s)",
  async (offBallot) => {
    const { result, output } = await assemble(
      [first, repeat, { series: 2, alias: false }],
      offBallot,
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ included: 20, deferred: 0 });
    const frozen = readFrozen(readFileSync(output, "utf8"));
    expect(frozen.cases).toHaveLength(20);
    expect(frozen.cases[0]?.cutoff).toBe(Date.UTC(2026, 0, 1));
    expect(frozen.cases[0]?.candidates.map((c) => c.id)).not.toContain(alias);
    if (offBallot) {
      expect(frozen.cases[0]?.candidates.map((c) => c.id)).toContain(130);
      expect(frozen.slots[0]).not.toContain(130);
    }
  },
);

it.each([
  ["before remapping", [first, repeat, remapped], false],
  ["after remapping", [remapped, first, repeat], false],
  ["outside the shortlist", [first, repeat, remapped], true],
] as const)(
  "rejects an alias conflict hidden by a repeated ballot (%s)",
  async (_, publications, offBallot) => {
    const { output, result } = await assemble(publications, offBallot);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(existsSync(output)).toBe(false);
  },
);

const full = Array.from({ length: 20 }, (_, i) => ({ series: i + 1, alias: false }));

it.each([
  ["two later repeats disagree on exclusions", [first, repeat, { ...repeat, at: 1, stale: true }]],
  ["an unoffered catalog alias is remapped", [{ ...first, alternate: alias }, remapped]],
  ["the last instant disagrees", [...full, { series: 20, alias: false, at: 19, stale: true }]],
  [
    "the clock moved backwards",
    [
      { ...first, at: 2 },
      { ...repeat, at: 1 },
    ],
  ],
] as const)("refuses an unprovable window when %s", async (_, issues) => {
  const { output, result } = await assemble(issues, false, false);
  expect(result.status).toBe(1);
  expect(existsSync(output)).toBe(false);
});

it("accepts matching aliases at one instant and ignores a remap strictly after case twenty", async () => {
  const { result } = await assemble(
    [first, { ...repeat, at: 0 }, ...full.slice(1), remapped],
    false,
    false,
  );
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ included: 20 });
});

it("selects the earlier input among equivalent same-time aliases in either arrival order", async () => {
  const early = { ...repeat, at: 1, cutoff: Date.UTC(2026, 0, 1) };
  const later = { ...first, at: 1 };
  for (const order of [
    [later, early],
    [early, later],
  ]) {
    const { output, result } = await assemble(order, false, false);
    expect(result.status, result.stderr).toBe(0);
    const [kept] = readFrozen(readFileSync(output, "utf8")).cases;
    expect(kept?.cutoff).toBe(early.cutoff);
    expect(kept?.candidates[0]?.id).toBe(alias);
  }
});
