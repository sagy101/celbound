import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { freeze, windowMs, type Snapshot } from "./snapshot";
import { checkSplit, inspectSplit } from "./split";
import { confirmationReadiness } from "./confirmation-readiness";
import { sample } from "./synthetic";

const development = freeze([sample()]);
function edition(i: number, series: number[]): Snapshot {
  const original = sample();
  const model = original.candidates[0];
  if (!model) throw Error("Missing first candidate");
  return {
    ...original,
    caseId: 100 + i,
    cutoff: original.cutoff + (i + 1) * (windowMs + 1),
    candidates: series.map((title, index) => ({
      ...model,
      id: 1000 + i * 100 + index,
      tmdbId: 10000 + title,
      genres: ["Genre " + String(index)],
    })),
  };
}

function inputs(cases: Snapshot[]) {
  const hold = freeze(cases);
  const families = [...development.cases, ...cases].flatMap((s) =>
    s.candidates.map(({ id, tmdbId }) => ({ id, family: tmdbId })),
  );
  const mapping = JSON.stringify({
    version: 1,
    development: development.sha256,
    confirmation: hold.sha256,
    families,
  });
  return { hold, mapping };
}

async function inspect(cases: Snapshot[], known = true) {
  const { hold, mapping } = inputs(cases);
  return checkSplit(development, hold, known ? mapping : undefined);
}

const separate = Array.from({ length: 20 }, (_, i) => edition(i, [2 * i, 2 * i + 1]));

it("checks confirmation costs offline without accepting outcomes or printing private inputs", () => {
  const dir = mkdtempSync(join(tmpdir(), "check-confirmation-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const { hold, mapping } = inputs(separate);
  const files = [JSON.stringify(development), JSON.stringify(hold), mapping].map((content, i) => {
    const file = join(dir, "private-" + String(i));
    writeFileSync(file, content, { mode: 0o600 });
    return file;
  });
  const run = (...options: string[]) =>
    spawnSync(
      process.execPath,
      [
        "--import",
        "data:text/javascript," +
          encodeURIComponent("globalThis.fetch=()=>{throw Error('offline')}"),
        "node_modules/jiti/lib/jiti-cli.mjs",
        "scripts/eval-discover.ts",
        "--check-confirmation",
        ...files,
        ...options,
      ],
      { env: {}, timeout: 10000, encoding: "utf8" },
    );
  const args = ["adaptive", "3000", "3000"];
  const result = run(...args);
  expect(result.status, result.stderr).toBe(0);
  expect(run(...args).stdout).toBe(result.stdout);
  expect(result.stdout).not.toMatch(/Quiet|first|tmdbId|cutoff|events|private-|sha256/);
  expect(JSON.parse(result.stdout)).toMatchObject({
    apiCalls: 0,
    costUsd: 0,
    status: "stop",
    reasons: ["estimated-cap"],
    maxBallotsByAttempts: 20,
    estimate: { requiredNanoUsd: 106_920_000, maxBallotsByCost: 18 },
  });
  for (const bad of [
    args.concat("outcomes"),
    args.with(0, "sonnet"),
    args.with(1, "0"),
    args.with(1, "-1"),
    args.with(2, "95239"),
  ]) {
    const response = run(...bad);
    expect(response.status).toBe(1);
    expect(response.stdout).toBe("");
    expect(response.stderr).not.toMatch(/private-|Quiet|outcomes/);
  }
}, 20000);

it("counts all draws and padding while distinguishing the assumed ceiling from actual spending", async () => {
  const { hold, mapping } = inputs(separate);
  const split = await inspectSplit(development, hold, mapping);
  const ready = confirmationReadiness(split, "rubric", 3000, 5000);
  expect(ready).toMatchObject({
    status: "review",
    reasons: [],
    maxBallotsByAttempts: 20,
    maxNonStartingBallots: 0,
    changedRequests: 20,
    estimate: {
      capNanoUsd: 100_000_000,
      requiredNanoUsd: 65_760_000,
      deployed: { inputTokens: 3000, paddedTokens: 3150, outputLimit: 256 },
      challenger: { inputTokens: 5000, paddedTokens: 5250, outputLimit: 256 },
    },
  });
  expect(confirmationReadiness(split, "relevant", 500, 500).reasons).toEqual([
    "identical-requests",
  ]);
  expect(confirmationReadiness(split, "long", 500, 500).estimate?.challenger).toMatchObject({
    paddedTokens: 564,
    outputLimit: 2048,
  });
  expect(() => confirmationReadiness(split, "adaptiveMedium", 500, 500)).toThrow();
  expect(() => confirmationReadiness(split, "deployed", 500, 500)).toThrow();
});

it("stops on structural failures while keeping zero-cost skipped and repeated cases distinct", async () => {
  async function check(cases: Snapshot[], known = true) {
    const { hold, mapping } = inputs(cases);
    const split = await inspectSplit(development, hold, known ? mapping : undefined);
    return confirmationReadiness(split, "rubric", 500, 500);
  }
  expect((await check(separate.slice(1))).reasons).toEqual(["start-limit"]);
  // Keep the same preference decay and canonical series in a later publication.
  const { cutoff } = edition(0, [0, 1]);
  const repeated = { ...edition(20, [0, 1]), cutoff, publishedAt: cutoff + 1 };
  expect(await check([...separate, repeated])).toMatchObject({
    reasons: ["attempt-limit"],
    split: { confirmation: { eligible: 21, distinct: 20 } },
  });
  expect((await check(separate, false)).reasons).toEqual(["unresolved"]);
  const early = separate.map((s, i) => ({ ...s, cutoff: sample().cutoff + i + 1 }));
  expect((await check(early)).reasons).toContain("overlap");
  const daily = separate.map((s, i) => ({ ...s, cutoff: sample().cutoff + windowMs + i + 1 }));
  expect((await check(daily)).reasons).toEqual(["single-group"]);
  const skipped = { ...edition(20, [0, 2]), events: [] };
  expect(await check([...separate, skipped])).toMatchObject({
    status: "review",
    split: { confirmationFeasibility: { requiredAttempts: 120, groupsIfAllScore: 19 } },
  });
  expect(await check([skipped])).toMatchObject({ status: "stop", estimate: null });
});

it("detects a shortage of distinct first starts before loading outcomes", async () => {
  const cases = Array.from({ length: 20 }, (_, i) => {
    if (i >= 3) return edition(i, [i * 2, i * 2 + 1]);
    // The first three ballots are different, but all three can only
    // receive credit for one of the same two remaining series.
    return { ...edition(i, [1, 2, 100 + i]), stale: [1002 + i * 100] };
  });
  for (const input of [cases, cases.toReversed()]) {
    const split = await inspect(input);
    expect(split.status).toBe("separate");
    expect(split.confirmation).toMatchObject({ eligible: 20, distinct: 20 });
    expect(split.confirmationFeasibility).toEqual({
      minimumStarts: 20,
      requiredAttempts: 120,
      attemptLimit: 120,
      publishableSeries: 36,
      startUpperBound: 19,
      groupsIfAllScore: null,
    });
  }
});

it("reports the full draw count even above the attempt limit", async () => {
  const cases = Array.from({ length: 21 }, (_, i) => edition(i, [i * 2, i * 2 + 1]));
  const split = await inspect(cases);
  expect(split.status).toBe("separate");
  expect(split.confirmationFeasibility).toMatchObject({
    requiredAttempts: 126,
    attemptLimit: 120,
    startUpperBound: 21,
    groupsIfAllScore: 21,
  });
});

it("moves an earlier assignment to free the sole remaining title for a later edition", async () => {
  const first = edition(0, [1, 2]);
  const last = { ...edition(1, [1, 3]), stale: [1101] };
  const split = await inspect([first, last]);
  expect(split.confirmationFeasibility).toMatchObject({
    publishableSeries: 2,
    startUpperBound: 2,
    groupsIfAllScore: 1,
  });
  const unresolved = await inspect([first, last], false);
  expect(unresolved.status).toBe("unresolved");
  expect(unresolved.confirmationFeasibility.groupsIfAllScore).toBeNull();
});

it("counts off-ballot series and credits a publication tie only once", async () => {
  const full = edition(
    0,
    Array.from({ length: 32 }, (_, i) => i),
  );
  const stale = freeze([full]).slots[0];
  if (!stale) throw Error("Missing slots");
  const held = { ...full, stale };
  const alias = {
    ...held,
    caseId: 9300,
    candidates: held.candidates.map((c) => ({ ...c, id: c.id + 100 })),
    stale: stale.map((id) => id + 100),
  };
  const split = await inspect([held, alias]);
  expect(split.confirmation.noAvailableSlots).toBe(2);
  expect(split.confirmationFeasibility).toMatchObject({
    requiredAttempts: 12,
    publishableSeries: 2,
    startUpperBound: 1,
    groupsIfAllScore: null,
  });
});

it("groups overlapping windows and links skipped editions without charging draws", async () => {
  const a = edition(0, [1, 2]);
  const b = edition(1, [3, 4]);
  const skipped = { ...edition(2, [1, 3, 5]), events: [] };
  const independent = await inspect([a, b]);
  expect(independent.confirmationFeasibility.groupsIfAllScore).toBe(2);
  const overlap = await inspect([{ ...a, publishedAt: a.cutoff + 2 }, b]);
  expect(overlap.confirmationFeasibility.groupsIfAllScore).toBe(1);
  const linked = await inspect([a, b, skipped]);
  expect(linked.confirmationFeasibility).toMatchObject({
    requiredAttempts: 12,
    publishableSeries: 4,
    startUpperBound: 2,
    groupsIfAllScore: 1,
  });
});
