import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { capture } from "./compare";
import { digest, freeze, type Frozen } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";
import { pairedReport } from "./paired-report";
import { pairedMarkdown } from "./report-markdown";

async function fixture(shared = false, firstPool = 12, secondPool = 12, challenger = "rubric") {
  const first = sample();
  const shift = 15 * 86400000;
  const second = {
    ...first,
    caseId: 2,
    cutoff: first.cutoff + shift,
    events: first.events.map((e) => ({ ...e, at: e.at + shift })),
    candidates: first.candidates.map((c, i) => ({
      ...c,
      id: c.id + 100,
      tmdbId: c.tmdbId === null || (shared && i === 1) ? c.tmdbId : c.tmdbId + 100,
    })),
  };
  first.candidates = first.candidates.slice(0, firstPool);
  second.candidates = second.candidates.slice(0, secondPool);
  const input = freeze([first, second]);
  const labels = sampleOutcomes(input);
  const next = labels.outcomes[1]?.start;
  if (!next) throw Error("Missing start");
  next.id += 100;
  return { input, labels, ...(await recordings(input, challenger)) };
}

async function recordings(input: Frozen, challenger: string) {
  const dir = mkdtempSync(join(tmpdir(), "paired-fixture-"));
  try {
    const { variants } = await capture(
      input,
      { arms: ["deployed", challenger], draws: 3, capNanoUsd: 100_000_000 },
      join(dir, "ledger"),
      {
        count: () => Promise.resolve(3000),
        generate: () => Promise.reject(new TypeError("offline")),
      },
    );
    const [a, b] = variants;
    if (!a || !b) throw Error("Missing arms");
    return { a, b };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Arm = Awaited<ReturnType<typeof fixture>>["a"];
function sign(arm: Arm) {
  arm.recorded.planHash = digest(arm.receipt.plan);
  arm.receipt.result = digest(arm.recorded);
}
function reverseOrder(arm: Arm, index: number, count = 3, size = 12) {
  const row = arm.recorded.rows[index];
  if (!row) throw Error("Missing case");
  for (let i = 0; i < count; i++)
    row.draws[i] = { order: Array.from({ length: size }, (_, j) => size - j) };
  sign(arm);
}

it("distinguishes opposite misses from identical misses despite equal arm averages", async () => {
  const { input, labels, a, b } = await fixture();
  reverseOrder(a, 0);
  reverseOrder(b, 1);
  const opposite = await pairedReport(input, labels, a, b);
  expect(opposite).toMatchObject({
    incumbent: { scores: { count: 2, mrr: 0.5, hits: 0.5 }, fallbacks: 3 },
    challenger: { scores: { count: 2, mrr: 0.5, hits: 0.5 }, fallbacks: 3 },
    paired: { wins: 1, losses: 1, ties: 0, deltaMRR: 0 },
    uncertainty: { groups: 2, interval: { low: -1, high: 1 } },
  });
  b.recorded.rows = structuredClone(a.recorded.rows);
  sign(b);
  expect(await pairedReport(input, labels, a, b)).toMatchObject({
    paired: { wins: 0, losses: 0, ties: 2, deltaMRR: 0 },
    uncertainty: { groups: 2, interval: { low: 0, high: 0 } },
  });
});

it("weights starts equally, retains fallback, and keeps linked cases in one block", async () => {
  const { input, labels, a, b } = await fixture(true);
  reverseOrder(a, 0, 1);
  const scores = await pairedReport(input, labels, a, b);
  expect(scores.paired?.deltaMRR).toBeCloseTo(1 / 6, 10);
  expect(scores.paired?.wins).toBe(1);
  expect(scores.uncertainty).toEqual({ groups: 1, interval: null });
  const reverse = await pairedReport(input, labels, b, a);
  expect(reverse.paired?.deltaMRR).toBeCloseTo(-1 / 6, 10);
  for (const row of labels.outcomes) row.start = null;
  expect(await pairedReport(input, labels, a, b)).toMatchObject({
    paired: null,
    uncertainty: { groups: 0, interval: null },
    incumbent: { scores: null },
    challenger: { scores: null },
  });
});

it("rejects substituted evidence even with recomputed checksums", async () => {
  const { input, labels, a, b } = await fixture();
  const check = (variant: Arm) => pairedReport(input, labels, a, variant);
  await expect(check(a)).rejects.toThrow();
  await expect(check({ ...b, arm: "medium" })).rejects.toThrow();
  await expect(check({ ...b, recorded: a.recorded })).rejects.toThrow();
  const request = b.receipt.plan.requests[0];
  if (!request) throw Error("Missing request");
  request.sha256 = "f".repeat(64);
  sign(b);
  await expect(check(b)).rejects.toThrow();
});

it("rejects an omitted ballot, reordered cases and unequal draws", async () => {
  const { input, labels, a, b } = await fixture();
  for (const fault of ["missing", "order", "draws"]) {
    const altered = structuredClone(b);
    if (fault === "missing") {
      altered.receipt.plan.requests.pop();
      altered.recorded.rows.splice(1, 1, { caseId: 2, draws: [] });
    } else if (fault === "order") {
      altered.receipt.plan.requests.reverse();
    } else {
      altered.receipt.plan.draws = 2;
      for (const row of altered.recorded.rows) row.draws.pop();
    }
    sign(altered);
    await expect(pairedReport(input, labels, a, altered)).rejects.toThrow();
  }
});

it("exposes opposite improvements in small and large eligible pools despite a positive pooled change", async () => {
  const { input, labels, a, b } = await fixture(false, 3);
  const first = labels.outcomes[0]?.start;
  const second = labels.outcomes[1]?.start;
  if (!first || !second) throw Error("Missing starts");
  first.id = 2;
  second.id = 108;
  reverseOrder(b, 0, 3, 3);
  reverseOrder(b, 1);
  const summary = await pairedReport(input, labels, a, b);
  expect(summary.paired?.deltaMRR).toBeCloseTo(0.15);
  expect(summary).toMatchObject({
    pools: {
      small: {
        local: { count: 1, mrr: 0.5 },
        incumbent: { count: 1, mrr: 0.5 },
        challenger: { count: 1, mrr: 1 },
        paired: { wins: 1, losses: 0, deltaMRR: 0.5 },
        uncertainty: { groups: 1, interval: null },
      },
      large: {
        local: { count: 1, mrr: 0.2 },
        incumbent: { count: 1, mrr: 0.2 },
        challenger: { count: 1, mrr: 0 },
        paired: { wins: 0, losses: 1, deltaMRR: -0.2 },
        uncertainty: { groups: 1, interval: null },
      },
    },
  });
  const md = pairedMarkdown(summary);
  expect(md).toContain("## All pools combined");
  expect(md).toMatch(/## 2–6 eligible candidates[^#]*was 0\.500[^#]*unavailable with 1 group/);
  expect(md).toMatch(
    /## 7 or more eligible candidates[^#]*was -0\.200[^#]*unavailable with 1 group/,
  );
});

it("separates six from seven eligible candidates and reports no comparison without a start", async () => {
  const { input, labels, a, b } = await fixture(false, 6, 7);
  expect(await pairedReport(input, labels, a, b)).toMatchObject({
    pools: {
      small: { local: { count: 1 }, paired: { ties: 1 } },
      large: { local: { count: 1 }, paired: { ties: 1 } },
    },
  });
  const first = labels.outcomes[0];
  if (!first) throw Error("Missing outcome");
  first.start = null;
  expect(await pairedReport(input, labels, a, b)).toMatchObject({
    pools: {
      small: {
        local: null,
        incumbent: null,
        challenger: null,
        paired: null,
        uncertainty: { groups: 0, interval: null },
      },
      large: { local: { count: 1 }, paired: { ties: 1 } },
    },
  });
});

it("uses the labels at invocation for both policies and the reported hash", async () => {
  const { input, labels, a, b } = await fixture();
  const expected = await pairedReport(input, labels, a, b);
  const pending = pairedReport(input, labels, a, b);
  const first = labels.outcomes[0]?.start;
  if (!first) throw Error("Missing start");
  first.id = 2;
  expect(await pending).toEqual(expected);
});

it("compares exactly the two evidence snapshots validated at invocation", async () => {
  const { input, labels, a, b } = await fixture();
  const expected = await pairedReport(input, labels, a, b);
  const pending = pairedReport(input, labels, a, b);
  Object.assign(b, a);
  reverseOrder(a, 0);
  expect(await pending).toEqual(expected);
});

it("separates identical requests from genuine input comparisons", async () => {
  const { input, labels, a, b } = await fixture(false, 12, 12, "relevant");
  reverseOrder(a, 0);
  const report = await pairedReport(input, labels, a, b);
  expect(report).toMatchObject({
    paired: { wins: 1, ties: 1 },
    contrast: {
      changedRequests: 0,
      identicalRequests: 2,
      paired: null,
      bothUsed: { paired: null },
    },
  });
  expect(pairedMarkdown(report)).toContain("0 changed requests");
});

it("keeps lone picks in the primary comparison but excludes them from matched orders", async () => {
  const s = sample();
  const input = freeze([{ ...s, candidates: s.candidates.slice(0, 3), stale: [2, 3] }]);
  const labels = sampleOutcomes(input);
  const { a, b } = await recordings(input, "rubric");
  reverseOrder(a, 0, 3, 3);
  reverseOrder(b, 0, 3, 3);
  const summary = await pairedReport(input, labels, a, b);
  expect(summary).toMatchObject({
    incumbent: { attempts: 3, fallbacks: 0, uncredited: 3, scores: { mrr: 1 } },
    challenger: { attempts: 3, fallbacks: 0, uncredited: 3, scores: { mrr: 1 } },
    contrast: {
      changedRequests: 1,
      paired: { ties: 1 },
      bothUsed: { matchedDraws: 0, paired: null },
    },
  });
  expect(pairedMarkdown(summary)).toContain("3 orders lost credit");
});

it("isolates changed requests with both model orders used on the same draw", async () => {
  const { input, labels, a, b } = await fixture();
  reverseOrder(a, 0, 2);
  reverseOrder(b, 0, 1);
  reverseOrder(b, 1, 1);
  const report = await pairedReport(input, labels, a, b);
  expect(report).toMatchObject({
    contrast: {
      changedRequests: 2,
      identicalRequests: 0,
      paired: { wins: 1, losses: 1 },
      bothUsed: {
        matchedDraws: 1,
        paired: { wins: 0, losses: 0, ties: 1 },
        challenger: { count: 1, mrr: 0 },
      },
    },
  });
  expect(pairedMarkdown(report)).toContain("1 matched draw");
});

it("detects recordings from different runs even if inputs, settings and responses match", async () => {
  const { input, labels, a, b } = await fixture();
  const next = await fixture();
  await expect(pairedReport(input, labels, a, next.b)).rejects.toThrow(/different runs/);
  const report = await pairedReport(input, labels, b, a);
  expect(report).toMatchObject({ schedule: "rotating-v1" });
  for (const arm of [a, b]) {
    Reflect.deleteProperty(arm.receipt.plan, "run");
    sign(arm);
  }
  const legacy = await pairedReport(input, labels, a, b);
  expect(legacy).toMatchObject({ schedule: null });
  expect(pairedMarkdown(legacy)).toContain("Order of provider calls is unverified");
});

it.each([true, false])(
  "keeps related catalogs together across pool sizes (middle start %s)",
  async (middle) => {
    const input = freeze(
      [0, 1, 2].map((i) => {
        const s = sample();
        s.caseId = i + 1;
        s.cutoff += i * 40 * 86400000;
        s.candidates = s.candidates.slice(0, i === 1 ? 5 : 12).map((c) => ({
          ...c,
          id: c.id + i * 100,
          // Different release IDs share a series on each side of the middle catalog.
          tmdbId: c.id === 2 && i === 1 ? 202 : c.id === 3 && i === 1 ? 403 : c.id + 200 + i * 100,
        }));
        return s;
      }),
    );
    const labels = sampleOutcomes(input);
    for (const [i, row] of labels.outcomes.entries()) {
      if (!row.start) throw Error("Missing outcome");
      row.start.id += i * 100;
      if (i === 1 && !middle) row.start = null;
    }
    const { a, b } = await recordings(input, "rubric");
    reverseOrder(a, 0);
    reverseOrder(a, 2);
    const result = await pairedReport(input, labels, a, b);
    const tied = { groups: 1, interval: null };
    expect(result).toMatchObject({
      eligibleStarts: middle ? 3 : 2,
      paired: { wins: 2, ties: middle ? 1 : 0, losses: 0 },
      uncertainty: tied,
      pools: {
        small: { uncertainty: { groups: middle ? 1 : 0, interval: null } },
        large: {
          challenger: { count: 2 },
          paired: { wins: 2, ties: 0, losses: 0, deltaMRR: 1 },
          uncertainty: tied,
        },
      },
    });
  },
);
