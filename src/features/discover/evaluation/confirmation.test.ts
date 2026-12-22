import { z } from "zod";
import { spawnSync } from "node:child_process";
import fs, {
  chmodSync,
  readFileSync,
  linkSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { confirmation } from "../../../../scripts/confirm-discover";
import { runCapture } from "../../../../scripts/paid-comparison";
import { receiptSchema } from "./recording";
import { confirmationClock } from "./confirmation-clock";
import { digest, freeze, windowMs } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

function fixture(size: number, cutoff = Date.UTC(2023, 0, 1)) {
  const dir = mkdtempSync(join(tmpdir(), "private-confirmation-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  function file(name: string, data: object) {
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify(data), { mode: 0o600 });
    return path;
  }
  const original = sample();
  const s = {
    ...original,
    cutoff,
    events: original.events.map((event) => ({ ...event, at: cutoff - 1000 })),
  };
  const dev = freeze([{ ...s, library: [3102] }]);
  const hold = freeze(
    Array.from({ length: size }, (_, i) => {
      const offset = (i + 1) * 100;
      return {
        ...s,
        caseId: i + 2,
        cutoff: s.cutoff + (windowMs + 1) * (i + 1),
        candidates: s.candidates.map((c) => ({
          ...c,
          id: c.id + offset,
          tmdbId: c.id + offset + 3000,
        })),
      };
    }),
  );
  const labels = sampleOutcomes(hold);
  for (const row of labels.outcomes) {
    if (!row.start) throw Error("Missing fictional start");
    row.start.id = (row.caseId - 1) * 100 + 7;
    row.draws = [];
  }
  const families = [s, ...hold.cases].flatMap((c) =>
    c.candidates.map((t) => ({ id: t.id, family: t.id })),
  );
  const map = (entries: typeof families) =>
    file("families", {
      version: 1,
      development: dev.sha256,
      confirmation: hold.sha256,
      families: entries,
    });
  const training = file("dev", dev),
    input = file("hold", hold),
    folder = join(dir, "draws");
  const outcomes = file("labels", labels);
  const args = (mapping: string) => [training, input, mapping, "rubric", folder];
  function run(mapping: string, mode = "--confirm-json", source: string | string[] = outcomes) {
    return spawnSync(
      process.execPath,
      [
        "node_modules/jiti/lib/jiti-cli.mjs",
        "scripts/eval-discover.ts",
        mode,
        ...args(mapping),
        ...(typeof source === "string" ? [source] : source),
      ],
      { env: {}, encoding: "utf8", timeout: 15000 },
    );
  }
  function capture(draws = "3") {
    let incumbent: string | undefined;
    return runCapture(
      [
        "--live",
        input,
        "--out",
        folder,
        "--arms",
        "deployed,rubric",
        "--draws",
        draws,
        "--max-usd",
        "0.10",
      ],
      "fictional",
      (url, init) => {
        if (typeof url === "string" && url.endsWith("count_tokens"))
          return Promise.resolve(Response.json({ input_tokens: 2000 }));
        const order = Array.from({ length: 12 }, (_, i) => i + 1);
        // Return the original shortlist for the incumbent and put the last slot first for the challenger.
        const { system } = z
          .object({ system: z.string() })
          .parse(JSON.parse(z.string().parse(init?.body)));
        incumbent ??= system;
        if (system !== incumbent) order.reverse();
        return Promise.resolve(
          Response.json({
            model: "claude-haiku-5-5",
            usage: { input_tokens: 2000, output_tokens: 30 },
            content: [{ type: "text", text: JSON.stringify({ order }) }],
            stop_reason: "end_turn",
          }),
        );
      },
    );
  }
  return { run, args, map, families, capture, outcomes, dir, labels, file, hold };
}

it.each(["labels", "actions"])(
  "verifies both recordings and accounting before opening %s",
  async (source) => {
    const { args, map, families, capture, file, hold, dir, outcomes } = fixture(1);
    const summary = await capture();
    const edition = hold.cases[0];
    if (!edition) throw Error("Missing fictional case");
    const path =
      source === "labels"
        ? outcomes
        : file("actions", {
            version: 1,
            sha256: hold.sha256,
            observedFrom: edition.cutoff,
            observedThrough: edition.cutoff + windowMs,
            continuous: true,
            series: edition.candidates.map(({ tmdbId }) => ({ tmdbId, history: "new", marks: [] })),
          });
    const common = args(map(families));
    const confirm = () =>
      confirmation("--confirm-json", [
        ...common,
        ...(source === "actions" ? ["--actions"] : []),
        path,
      ]);
    const opens = vi.spyOn(fs, "openSync");
    syncBuiltinESMExports();
    onTestFinished(() => {
      opens.mockRestore();
      syncBuiltinESMExports();
    });
    const reads = () => opens.mock.calls.filter(([target]) => target === path).length;
    await expect(confirm()).resolves.toMatchObject({ apiCalls: 0 });
    expect(reads()).toBe(1);
    opens.mockClear();
    for (const arm of ["deployed", "rubric"]) {
      const name = "draws/" + arm + ".receipt.json";
      const receipt = receiptSchema.parse(JSON.parse(readFileSync(join(dir, name), "utf8")));
      file(name, { ...receipt, plan: { ...receipt.plan, snapshot: "0".repeat(64) } });
      await expect(confirm()).rejects.toThrow("Policy or request mismatch");
      expect(reads()).toBe(0);
      file(name, receipt);
    }
    summary.accounting.inputTokens++;
    file("draws/summary.json", summary);
    await expect(confirm()).rejects.toThrow("Capture totals do not reconcile");
    expect(reads()).toBe(0);
  },
);

it("retains all starts but withholds precision when related seasons connect otherwise separate windows", async () => {
  const { run, map, families, capture } = fixture(20);
  await capture();
  const grouped = map(
    families.map((f) => (f.id > 100 && f.id % 100 === 1 ? { ...f, family: 85001 } : f)),
  );
  const a = run(grouped);
  expect(a.status, a.stderr).toBe(0);
  expect(JSON.parse(a.stdout)).toMatchObject({
    verdict: "inconclusive",
    apiCalls: 0,
    costUsd: 0,
    confirmation: {
      actionEvidence: null,
      scoredStarts: 20,
      minimumStartsMet: true,
      split: {
        status: "separate",
        confirmationFeasibility: { startUpperBound: 20, groupsIfAllScore: 1 },
      },
      againstLocal: { paired: { wins: 20 }, uncertainty: { groups: 1, interval: null } },
    },
    paired: { wins: 20 },
    uncertainty: { groups: 1, interval: null },
    pools: { large: { uncertainty: { groups: 1 } } },
    contrast: { bothUsed: { uncertainty: { groups: 1 } } },
  });
  expect(a.stdout).toBe(run(grouped).stdout);
  const markdown = run(grouped, "--confirm");
  expect(markdown.status, markdown.stderr).toBe(0);
  expect(markdown.stdout).toContain("20 of 20");
  expect(markdown.stdout).toContain("minus local");
  expect(markdown.stdout).toContain("Supplied labels");
  expect(markdown.stdout + a.stdout).not.toMatch(
    /private-confirmation|Quiet|tmdbId|caseId|\b85001\b|firstContact|features/,
  );
  const independent = run(map(families));
  expect(JSON.parse(independent.stdout)).toMatchObject({
    uncertainty: { groups: 20, interval: { low: 1, high: 1 } },
    confirmation: {
      split: { confirmationFeasibility: { startUpperBound: 20, groupsIfAllScore: 20 } },
      againstLocal: { uncertainty: { groups: 20 } },
    },
  });
}, 20000);

it("derives the first start from private actions and distinguishes supplied labels", async () => {
  const { run, map, families, capture, hold, file, labels } = fixture(1);
  await capture();
  const mapping = map(families);
  const edition = hold.cases[0];
  if (!edition) throw Error("Missing edition");
  const mark = {
    source: "manual",
    action: "episode",
    seasonNumber: 1,
    episodeNumber: 1,
    undone: false,
    priorWatches: 0,
  };
  const actions = {
    version: 1,
    sha256: hold.sha256,
    observedFrom: edition.cutoff,
    observedThrough: edition.cutoff + windowMs,
    continuous: true,
    series: edition.candidates.toReversed().map(({ tmdbId, id }) => ({
      tmdbId,
      history: "new",
      marks: id === 101 || id === 107 ? [{ at: edition.cutoff + id, ...mark }] : [],
    })),
  };
  const supplied = labels.outcomes[0]?.start;
  if (!supplied) throw Error("Missing fictional start");
  supplied.at = edition.cutoff + supplied.id;
  const legacy = run(mapping, "--confirm-json", file("later", labels));
  expect(legacy.status, legacy.stderr).toBe(0);
  expect(JSON.parse(legacy.stdout)).toMatchObject({
    confirmation: { actionEvidence: null },
    labelsHash: digest(labels),
    paired: { wins: 1 },
  });
  const path = file("actions", actions);
  const args = ["--actions", path];
  const derived = run(mapping, "--confirm-json", args);
  expect(derived.status, derived.stderr).toBe(0);
  const result = z.object({ labelsHash: z.hash("sha256") }).parse(JSON.parse(derived.stdout));
  expect(JSON.parse(derived.stdout)).toMatchObject({
    confirmation: { scoredStarts: 1, actionEvidence: digest(actions) },
    local: { topOne: 1 },
    paired: { losses: 1 },
  });
  expect(result.labelsHash).not.toBe(digest(labels));
  const markdown = run(mapping, "--confirm", args);
  expect(markdown.status, markdown.stderr).toBe(0);
  expect(markdown.stdout).toContain("Action evidence SHA-256 · " + digest(actions));
  expect(markdown.stdout).toContain("Labels SHA-256 · " + result.labelsHash);
  const conflict = {
    ...actions,
    series: actions.series.map((row) =>
      row.tmdbId === 3102 ? { ...row, marks: [{ at: edition.cutoff + 100, ...mark }] } : row,
    ),
  };
  const readded = run(mapping, "--confirm-json", [
    "--actions",
    file("conflicting-membership", conflict),
  ]);
  expect(readded.status).toBe(1);
  expect(readded.stdout).toBe("");
  chmodSync(path, 0o644);
  const exposed = run(mapping, "--confirm-json", args);
  expect(exposed.status).toBe(1);
  expect(exposed.stdout).toBe("");
  expect(derived.stdout + markdown.stdout + exposed.stderr).not.toMatch(
    /private-confirmation|tmdbId|caseId|seasonNumber|observedFrom|priorWatches|\b3101\b/,
  );
}, 20000);

it("checks overlap and missing families before opening private labels and refuses incomplete evidence", async () => {
  const { run, map, families, capture, outcomes, dir } = fixture(2);
  const blocked = run(map(families.slice(1)), "--confirm-json", join(dir, "does-not-exist"));
  expect(blocked.status).toBe(1);
  expect(blocked.stderr).toContain("unresolved");
  const overlap = run(map(families.map((f) => (f.id === 101 ? { ...f, family: 1 } : f))));
  expect(overlap.stderr).toContain("overlap");
  await capture();
  const short = run(map(families));
  expect(JSON.parse(short.stdout)).toMatchObject({
    confirmation: { minimumStartsMet: false, scoredStarts: 2 },
  });
  chmodSync(outcomes, 0o644);
  const exposed = run(map(families));
  for (const result of [blocked, overlap, exposed]) {
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toMatch(/private-confirmation|does-not-exist|Quiet|tmdbId/);
  }
}, 20000);

it.each([
  "missing",
  "reordered",
  "partial",
  "shared folder",
  "linked recording",
  "exposed receipt",
  "symlink",
])("refuses incomplete or exposed confirmation evidence (%s)", async (fault) => {
  const { run, map, families, capture, dir, file } = fixture(1);
  const summary = await capture();
  const folder = join(dir, "draws");
  const reservation = join(folder, "reservation.json");
  if (fault === "missing") rmSync(reservation);
  if (fault === "reordered") {
    const { attempts, reservedNanoUsd } = summary.accounting;
    const hash = digest(summary.variants.map(({ fingerprint }) => fingerprint).toReversed());
    file("draws/reservation.json", { attempts, reservedNanoUsd, hash });
  }
  if (fault === "partial") file("draws/partial.jsonl", {});
  if (fault === "shared folder") chmodSync(folder, 0o755);
  if (fault === "linked recording")
    linkSync(join(folder, "rubric.recording.json"), join(dir, "copy"));
  if (fault === "exposed receipt") chmodSync(join(folder, "deployed.receipt.json"), 0o644);
  if (fault === "symlink") {
    const saved = join(dir, "original");
    renameSync(reservation, saved);
    symlinkSync(saved, reservation);
  }

  const result = run(map(families));
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("Cannot verify the private confirmation files");
  expect(result.stderr).not.toContain(dir);
});

it("leaves single draws in development even when all other evidence matches", async () => {
  const { run, map, families, capture } = fixture(2);
  await capture("1");
  const short = run(map(families));
  expect(short.status).toBe(1);
  expect(short.stdout).toBe("");
  expect(short.stderr).not.toContain("private-confirmation");
});

it("rejects a confirmation above the capture limit before reading recordings or outcomes", () => {
  const { run, map, families, dir } = fixture(21);
  const result = run(map(families), "--confirm-json", join(dir, "missing"));
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("126 attempts exceed the limit of 120");
  expect(result.stderr).not.toMatch(/private-confirmation|missing|ENOENT/);
});

it("waits for the last 14-day window before opening any recordings or labels", () => {
  const { run, map, families, dir } = fixture(2, Date.now() - 2 * (windowMs + 1) - 2 * 86400000);
  const result = run(map(families), "--confirm", join(dir, "missing"));
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("14 days");
  expect(result.stderr).not.toMatch(/private-confirmation|missing|ENOENT/);
});

it("rejects a claim of future follow-up even after all editions have matured", async () => {
  const { run, map, families, capture, labels, file } = fixture(2);
  await capture();
  labels.outcomes = labels.outcomes.map((row, i) =>
    i === 0 ? { ...row, followedThrough: Date.now() + 86400000 } : row,
  );
  const result = run(map(families), "--confirm-json", file("future", labels));
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).not.toMatch(/private-confirmation|Quiet|tmdbId/);
});

it.each(["before publication", "after the scoring clock", "missing labels", "missing actions"])(
  "rejects an invalid capture time before reading outcomes (%s)",
  async (fault) => {
    const { run, map, families, capture, file, dir, outcomes } = fixture(2);
    const summary = await capture();
    const started = fault === "before publication" ? Date.UTC(2023, 0, 16) : Date.now() - 1000;
    file("draws/summary.json", { ...summary, started, elapsedMs: 86400000 });
    let source: string | string[] = outcomes;
    if (fault === "missing labels") source = join(dir, "missing");
    if (fault === "missing actions") source = ["--actions", join(dir, "missing")];
    const result = run(map(families), "--confirm-json", source);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Capture");
    expect(result.stderr).not.toMatch(/private-confirmation|Quiet|tmdbId/);
  },
);

it("includes skipped publications and accepts equality at every confirmation boundary", () => {
  const first = sample();
  const publishedAt = first.cutoff + 1;
  const asOf = publishedAt + windowMs;
  const input = freeze([{ ...first, caseId: 2, events: [], publishedAt }, first]);
  expect(confirmationClock(input, asOf - 1).mature).toBe(false);
  const clock = confirmationClock(input, asOf);
  expect(clock.mature).toBe(true);
  const capture = { started: publishedAt, elapsedMs: windowMs };
  expect(clock.capture.safeParse(capture).success).toBe(true);
  expect(clock.capture.safeParse({ ...capture, started: publishedAt - 1 }).success).toBe(false);
  expect(clock.capture.safeParse({ ...capture, elapsedMs: windowMs + 1 }).success).toBe(false);
  const labels = (followedThrough: number) => ({ outcomes: [{ followedThrough }] });
  expect(clock.labels.safeParse(labels(asOf)).success).toBe(true);
  expect(clock.labels.safeParse(labels(asOf + 1)).success).toBe(false);
});
