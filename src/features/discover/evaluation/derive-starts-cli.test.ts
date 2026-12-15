import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { z } from "zod";
import { digest, freeze, windowMs } from "./snapshot";
import { sample } from "./synthetic";

function setup() {
  const root = mkdtempSync(join(tmpdir(), "private-starts-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const manifest = join(root, "development.json");
  const actions = join(root, "actions.json");
  const output = join(root, "labels.json");
  const cutoff = Date.UTC(2024, 0, 1);
  const caseId = 837421;
  const candidates = sample()
    .candidates.slice(0, 3)
    .map((c, i) => ({
      ...c,
      id: 692030 + i,
      tmdbId: 271540 + i,
    }));
  const frozen = freeze([
    { ...sample(), caseId, cutoff, candidates, events: [], context: { "Tag: Quiet": 4 } },
  ]);
  const mark = {
    at: cutoff + 100,
    source: "manual",
    action: "episode",
    seasonNumber: 1,
    episodeNumber: 1,
    undone: false,
    priorWatches: 0,
  };
  const evidence = {
    version: 1,
    sha256: frozen.sha256,
    observedFrom: cutoff,
    observedThrough: cutoff + windowMs,
    continuous: true,
    series: [
      { tmdbId: 271540, history: "new", marks: [{ ...mark, at: cutoff + 200 }] },
      { tmdbId: 271541, history: "new", marks: [mark] },
      { tmdbId: 271542, history: "new", marks: [] },
    ],
  };
  writeFileSync(manifest, JSON.stringify(frozen), { mode: 0o600 });
  writeFileSync(actions, JSON.stringify(evidence), { mode: 0o600 });

  function run() {
    const result = spawnSync(
      process.execPath,
      [
        "node_modules/jiti/lib/jiti-cli.mjs",
        "scripts/eval-discover.ts",
        "--derive-starts",
        manifest,
        actions,
        output,
      ],
      { env: {}, timeout: 10000, encoding: "utf8" },
    );
    expect((result.stdout + result.stderr).replaceAll(/[0-9a-f]{64}/g, "")).not.toMatch(
      /private-starts-|development\.json|actions\.json|labels\.json|Quiet|837421|69203\d|27154\d|1704067200|PrivateTitle/,
    );
    return result;
  }
  return { manifest, actions, output, run, caseId, evidence, mark };
}

it("writes only the earliest start in the edition and exposes aggregate receipts", () => {
  const { run, output, evidence, caseId, mark } = setup();
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  expect(statSync(output).mode & 0o777).toBe(0o600);
  const labels = z.record(z.string(), z.json()).parse(JSON.parse(readFileSync(output, "utf8")));
  expect(labels).toEqual({
    sha256: evidence.sha256,
    outcomes: [
      {
        caseId,
        start: { id: 692031, ...mark },
        followedThrough: evidence.observedThrough,
        draws: [],
      },
    ],
  });
  expect(JSON.parse(result.stdout)).toMatchObject({
    evidenceHash: digest(evidence),
    labelsHash: digest(labels),
    starts: 1,
    editions: 1,
  });
});

it.each(["missing series", "malformed", "public actions", "public manifest", "overwrite"])(
  "refuses %s without leaking data or changing the destination",
  (fault) => {
    const { run, actions, manifest, output, evidence } = setup();
    if (fault === "missing series")
      writeFileSync(actions, JSON.stringify({ ...evidence, series: evidence.series.slice(0, 2) }));
    if (fault === "malformed") writeFileSync(actions, "PrivateTitle");
    if (fault === "public actions") chmodSync(actions, 0o644);
    if (fault === "public manifest") chmodSync(manifest, 0o644);
    if (fault === "overwrite") writeFileSync(output, "PrivateTitle", { mode: 0o600 });
    const result = run();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    if (fault === "overwrite") expect(readFileSync(output, "utf8")).toBe("PrivateTitle");
    else expect(existsSync(output)).toBe(false);
  },
);
