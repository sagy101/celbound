import { z } from "zod";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { digest, freeze, readFrozen } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

function run(...args: string[]) {
  return runInLocale("en_US.UTF-8", ...args);
}

function runInLocale(locale: string, ...args: string[]) {
  return spawnSync(
    process.execPath,
    ["node_modules/jiti/lib/jiti-cli.mjs", "scripts/eval-discover.ts", ...args],
    {
      encoding: "utf8",
      timeout: 10000,
      env: { LC_ALL: locale },
    },
  );
}

function expectRejection(result: ReturnType<typeof run>, diagnostic: RegExp) {
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr.trim()).toMatch(diagnostic);
}

function rejectLinked(file: string, ...args: string[]) {
  const alias = file + ".link";
  linkSync(file, alias);
  try {
    const result = run(...args);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain(file);
  } finally {
    unlinkSync(alias);
  }
}

it("freezes once in private storage and reproduces the exact replay without echoing private data", () => {
  const root = mkdtempSync(join(tmpdir(), "eval-"));
  try {
    const source = join(root, "source.json");
    const saved = join(root, "saved.json");
    const outcomes = saved + ".outcomes.json";
    writeFileSync(source, JSON.stringify([sample()]), { mode: 0o600 });
    expect(run("--freeze", source, saved).status).toBe(0);
    expect(statSync(saved).mode & 0o777).toBe(0o600);
    expect(run("--freeze", source, saved).status).toBe(1);
    const data = sampleOutcomes(readFrozen(readFileSync(saved, "utf8")));
    writeFileSync(outcomes, JSON.stringify(data), { mode: 0o600 });
    rejectLinked(outcomes, "--replay", saved);
    const first = run("--replay", saved);
    expect(first.status).toBe(0);
    expect(first.stdout).toContain('"apiCalls": 0');
    expect(first.stdout).toEqual(run("--replay", saved, outcomes).stdout);
    writeFileSync(outcomes, '{"private label":broken}');
    const invalid = run("--replay", saved);
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).not.toContain("private label");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it("will not freeze a manifest from a hard-linked input", () => {
  const root = mkdtempSync(join(tmpdir(), "eval-alias-"));
  try {
    const source = join(root, "source.json");
    const output = join(root, "snapshot.json");
    writeFileSync(source, JSON.stringify([sample()]), { mode: 0o600 });
    linkSync(source, source + ".alias");
    const result = run("--freeze", source, output);
    expect(result.status).toBe(1);
    expect(result.stderr).not.toContain(root);
    expect(existsSync(output)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it.each(["worktree", "repository"])("keeps snapshots outside every Git %s", (kind) => {
  const root = mkdtempSync(join(tmpdir(), "eval-private-"));
  try {
    const source = join(root, "cases.json");
    const checkout = join(root, "checkout");
    mkdirSync(checkout);
    const marker = join(checkout, ".git");
    const folder = join(checkout, "results");
    const output = join(folder, "snapshot.json");
    if (kind === "worktree") writeFileSync(marker, "gitdir: ../worktrees/test");
    else mkdirSync(marker);
    mkdirSync(folder);
    writeFileSync(source, JSON.stringify([sample()]), { mode: 0o600 });
    const result = run("--freeze", source, output);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("outside");
    expect(result.stderr).not.toContain(root);
    expect(existsSync(output)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("distinguishes synthetic orders and measured rankings", () => {
  const result = run("--offline");
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('"source": "synthetic"');
  expect(result.stdout).toContain('"fallbacks": 1');
  expect(result.stdout).toContain('"retrieval": "missingMapping"');
});

it("simulates model and audience policies without presenting estimates as real costs", () => {
  const result = run("--simulate");
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('"apiCalls": 0');
  expect(result.stdout).toContain('"costUsd": 0');
  expect(result.stdout).toContain('"attempts": 24');
  expect(result.stdout).toContain('"changedBallots": 1');
  expect(result.stdout).toContain('"policy": "mal"');
  expect(result.stdout).not.toContain("followedThrough");
});

it("measures lost conflicts on the actual slots without outcomes or identifiable preferences", () => {
  const root = mkdtempSync(join(tmpdir(), "eval-inputs-"));
  try {
    const s = sample();
    const names = Array.from({ length: 20 }, (_, i) => "Tag: Private" + String(i).padStart(2, "0"));
    s.context = Object.fromEntries(names.map((k, i) => [k, i < 16 ? 20 : -2]));
    for (const item of s.candidates) item.features = Object.fromEntries(names.map((k) => [k, 1]));
    const file = join(root, "manifest.json");
    writeFileSync(file, JSON.stringify(freeze([s])), { mode: 0o600 });
    const response = run("--inputs", file);
    expect(response.status, response.stderr).toBe(0);
    expect(response.stdout).not.toContain("Private");
    expect(JSON.parse(response.stdout)).toMatchObject({
      apiCalls: 0,
      costUsd: 0,
      cases: [
        {
          current: { preferences: 16, negative: 0, conflicts: 0 },
          relevant: { preferences: 16, negative: 0, conflicts: 0 },
          signed: { preferences: 16, negative: 4, conflicts: 0 },
          aligned: { preferences: 16, negative: 4, conflicts: 12 },
        },
      ],
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("reproduces both aggregate report formats without exposing inputs or private paths", () => {
  const root = mkdtempSync(join(tmpdir(), "private-report-"));
  try {
    const file = join(root, "manifest.json");
    const input = freeze([{ ...sample(), caseId: 91459937 }]);
    const outcomes = file + ".outcomes.json";
    const data = sampleOutcomes(input);
    writeFileSync(file, JSON.stringify(input), { mode: 0o600 });
    writeFileSync(outcomes, JSON.stringify(data), { mode: 0o600 });
    rejectLinked(file, "--report", file);
    const first = run("--report", file);
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toBe(run("--report", file, outcomes).stdout);
    expect(first.stdout).toContain("Inconclusive");
    expect(first.stdout).toContain("| Paired local | 1 | 1.000 | 1.000 | 1.000 |");
    expect(first.stdout).toContain("95% interval unavailable");
    expect(first.stdout).toContain("0 API calls");
    expect(first.stdout).toContain(input.sha256);
    const json = run("--report-json", file);
    expect(json.status, json.stderr).toBe(0);
    expect(JSON.parse(json.stdout)).toMatchObject({
      version: 1,
      apiCalls: 0,
      costUsd: 0,
      verdict: "inconclusive",
      paired: { ties: 1, deltaMRR: 0 },
      uncertainty: { groups: 1, interval: null },
    });
    writeFileSync(outcomes, JSON.stringify({ ...data, sha256: "f".repeat(64) }));
    const mismatch = run("--report", file);
    const missing = run("--report-json", file, file + ".missing");
    for (const failure of [mismatch, missing]) {
      expect(failure.status).toBe(1);
      expect(failure.stdout).toBe("");
    }
    for (const result of [first, json, mismatch, missing])
      expect(result.stdout + result.stderr).not.toMatch(
        /91459937|Quiet|tmdbId|caseId|private-report-|followedThrough|features|cutoff/,
      );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it.each(["--stories-synthetic", "--wildcard-synthetic", "--archive-synthetic"])(
  "only accepts %s with no path, credentials or output file",
  (option) => {
    const response = run(option);
    expect(response.status, response.stderr).toBe(0);
    expect(response.stdout).toEqual(run(option).stdout);
    expect(JSON.parse(response.stdout)).toMatchObject({
      source: "synthetic",
      apiCalls: 0,
      costUsd: 0,
    });
    const invalid = run(option, "library.json");
    expect(invalid.status).toBe(1);
    expect(invalid.stdout).toBe("");
  },
);

it("accepts a separate request receipt and suppresses details on a mismatched file", async () => {
  const { capture } = await import("./compare");
  const { digest } = await import("./snapshot");
  const folder = mkdtempSync(join(tmpdir(), "ordered-report-"));
  try {
    const frozen = freeze([sample()]);
    const path = (file: string) => join(folder, file);
    const { variants } = await capture(
      frozen,
      { arms: ["deployed", "rubric"], draws: 1, capNanoUsd: 100_000_000 },
      path("budget"),
      {
        count: () => Promise.resolve(3000),
        generate: () => Promise.reject(new TypeError("offline")),
      },
    );
    const [a, b] = variants;
    if (!a || !b) throw Error("Missing simulations");
    writeFileSync(path("input"), JSON.stringify(frozen), { mode: 0o600 });
    writeFileSync(path("labels"), JSON.stringify(sampleOutcomes(frozen)), { mode: 0o600 });
    writeFileSync(path("receipt"), JSON.stringify(a.receipt), { mode: 0o600 });
    writeFileSync(path("recording"), JSON.stringify(a.recorded), { mode: 0o600 });
    const args = [path("input"), path("labels"), path("receipt"), path("recording")];
    rejectLinked(path("recording"), "--report-json", ...args);
    const saved = run("--report-json", ...args);
    expect(saved.status).toBe(0);
    expect(JSON.parse(saved.stdout)).toMatchObject({
      recording: { receipt: digest(a.receipt), arm: "deployed" },
      apiCalls: 0,
    });
    expect(run("--report", ...args).stdout).toContain(digest(a.receipt));
    writeFileSync(path("recording"), JSON.stringify(b.recorded));
    const swapped = run("--report-json", ...args);
    expect(swapped.status).toBe(1);
    expect(swapped.stdout).toBe("");
    expect(swapped.stderr).not.toContain(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 15000);

it("replays two declared arms across locales without disclosing private paths or case-level data", async () => {
  const { capture } = await import("./compare");
  const folder = mkdtempSync(join(tmpdir(), "private-paired-"));
  try {
    const fixture = sample();
    // Ö sorts before Q in English and after Z in Swedish, crossing the ten-trait cutoff.
    const tags = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "Quiet", "Öland"];
    const first = fixture.candidates[0];
    if (!first) throw Error("Missing sample candidate");
    first.features = Object.fromEntries(tags.map((tag) => ["Tag: " + tag, 1]));
    const frozen = freeze([{ ...fixture, caseId: 91459937 }]);
    const file = (name: string, data: object) => {
      const path = join(folder, name);
      writeFileSync(path, JSON.stringify(data), { mode: 0o600 });
      return path;
    };
    const { variants } = await capture(
      frozen,
      { arms: ["deployed", "rubric"], draws: 3, capNanoUsd: 100_000_000 },
      join(folder, "ledger"),
      {
        count: () => Promise.resolve(3000),
        generate: () => Promise.reject(new TypeError("offline")),
      },
    );
    const snapshot = file("snapshot", frozen);
    // Keep previously recorded English requests reproducible, even on another host.
    const inputs = runInLocale("sv_SE.UTF-8", "--inputs", snapshot);
    expect(inputs.status, inputs.stderr).toBe(0);
    expect(JSON.parse(inputs.stdout)).toMatchObject({
      cases: [{ current: { matched: 0 }, aligned: { matched: 1 } }],
    });
    const args = [
      snapshot,
      file("labels", sampleOutcomes(frozen)),
      ...variants.flatMap(({ arm, receipt, recorded }) => [
        arm,
        file(arm + ".receipt", receipt),
        file(arm + ".recorded", recorded),
      ]),
    ];
    rejectLinked(join(folder, "deployed.receipt"), "--paired-json", ...args);
    const json = run("--paired-json", ...args);
    expect(json.status, json.stderr).toBe(0);
    const swedish = runInLocale("sv_SE.UTF-8", "--paired-json", ...args);
    expect(swedish.status, swedish.stderr).toBe(0);
    expect(swedish.stdout).toBe(json.stdout);
    expect(JSON.parse(json.stdout)).toMatchObject({
      apiCalls: 0,
      costUsd: 0,
      verdict: "inconclusive",
      incumbent: { arm: "deployed", fallbacks: 3 },
      challenger: { arm: "rubric", fallbacks: 3 },
      paired: { ties: 1, deltaMRR: 0 },
      uncertainty: { groups: 1, interval: null },
    });
    const md = run("--paired", ...args);
    expect(md.status, md.stderr).toBe(0);
    expect(md.stdout).toBe(run("--paired", ...args).stdout);
    expect(md.stdout).toContain("rubric minus deployed");
    expect(md.stdout).toContain("Inconclusive");
    const bad = run("--paired-json", ...args.slice(0, -1), join(folder, "missing"));
    expect(bad.status).toBe(1);
    expect(bad.stdout).toBe("");
    for (const result of [json, md, bad])
      expect(result.stdout + result.stderr).not.toMatch(
        /91459937|Quiet|tmdbId|caseId|private-paired-|followedThrough|features|cutoff/,
      );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 30000);

it("compares list composition before follow-up without inventing starts or exposing slots", () => {
  const root = mkdtempSync(join(tmpdir(), "audience-composition-"));
  try {
    const s = sample();
    s.events = [];
    s.candidates = s.candidates.slice(0, 3).map((c) => ({
      ...c,
      quality: c.id === 3 ? 99 : c.id === 1 ? 60 : 74,
      mal: { mean: c.id === 3 ? 10 : c.id === 1 ? 9 : 5, votes: 2, at: s.cutoff },
    }));
    const file = join(root, "manifest.json");
    writeFileSync(file, JSON.stringify(freeze([s])), { mode: 0o600 });
    rejectLinked(file, "--audience-preview", file);
    const result = run("--audience-preview", file);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).not.toMatch(/Quiet|candidates|slots|votes|scored|start|mrr/);
    const report = z.looseObject({ policies: z.array(z.json()) }).parse(JSON.parse(result.stdout));
    expect(report).toMatchObject({
      source: "composition",
      editions: 1,
      eligible: 3,
      matched: 3,
      bothRated: 3,
    });
    expect(report.policies).toContainEqual({
      policy: "anilist",
      changedFirst: 0,
      moved: 0,
      newEntries: 0,
      removed: 0,
    });
    expect(report.policies).toContainEqual({
      policy: "malRaw",
      changedFirst: 1,
      moved: 2,
      newEntries: 0,
      removed: 0,
    });
    const extra = run("--audience-preview", file, "unrelated");
    expectRejection(extra, /^Usage: eval:discover .*--audience-preview <manifest>.*$/);
    expect(extra.stderr).not.toMatch(/audience-composition-|manifest\.json|Quiet/);
    writeFileSync(file, JSON.stringify(freeze([sample()])));
    expectRejection(
      run("--audience-preview", file),
      /^No MAL data for publishable titles at the snapshot cutoff$/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it.each(["--audience-preview", "--audience", "--replay", "--inputs"])(
  "keeps owner file names out of %s diagnostics",
  (mode) => {
    const root = mkdtempSync(join(tmpdir(), "missing-private-edition-"));
    try {
      const result = run(mode, join(root, "owner-file.json"));
      expectRejection(result, /^Cannot read or write evaluation files\./);
      expect(result.stderr).not.toMatch(/missing-private-edition|owner-file|\.ts:/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

function repeatedInputs() {
  const root = mkdtempSync(join(tmpdir(), "private-coverage-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const s = sample();
  const first = join(root, "earlier.json");
  const second = join(root, "later.json");
  writeFileSync(first, JSON.stringify(freeze([s])), { mode: 0o600 });
  writeFileSync(second, JSON.stringify(freeze([{ ...s, cutoff: s.cutoff + 1 }])), {
    mode: 0o600,
  });
  return { s, first, second };
}

it("rejects a linked second file for repeated inputs", () => {
  const { first, second } = repeatedInputs();
  rejectLinked(second, "--inputs", first, second);
});

it("compares repeated inputs from separate private files even when local case numbers overlap", () => {
  const { first, second } = repeatedInputs();
  const result = run("--inputs", first, second);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).not.toMatch(/private-coverage|Quiet|[a-f0-9]{32}/);
  expect(JSON.parse(result.stdout)).toMatchObject({
    apiCalls: 0,
    costUsd: 0,
    ballots: 2,
    distinctRequests: { deployed: 1 },
    cases: [{ current: { slots: 12 } }, { current: { slots: 12 } }],
  });
});

it("rejects a mismatched digest in repeated inputs without exposing the file name", () => {
  const { s, first, second } = repeatedInputs();
  writeFileSync(second, JSON.stringify({ ...freeze([s]), sha256: "0".repeat(64) }));
  const invalid = run("--inputs", first, second);
  expect(invalid.status).toBe(1);
  expect(invalid.stdout).toBe("");
  expect(invalid.stderr).not.toContain("later.json");
});

it("rejects inverted dismissals in correctly hashed legacy snapshots for repeated inputs", () => {
  const { s, first, second } = repeatedInputs();
  const { version, cases, slots } = freeze([s]);
  for (const c of cases) for (const event of c.events) event.source = "dismiss";
  const legacy = { version, cases, slots };
  writeFileSync(second, JSON.stringify({ ...legacy, sha256: digest(legacy) }));
  const feedback = run("--inputs", first, second);
  expect(feedback.status).toBe(1);
  expect(feedback.stdout).toBe("");
  expect(feedback.stderr.trim()).toBe("Invalid feedback direction");
});
