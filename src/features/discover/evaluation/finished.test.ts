import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { freeze, type Frozen } from "./snapshot";
import { sample } from "./synthetic";
import { finished } from "./finished";

const original = sample();
const at = original.cutoff;

function completion(tmdbId = 201, offset = 0) {
  return {
    tmdbId,
    family: tmdbId + 1000,
    firstContactAt: at + 1,
    finishedAt: at + 1000 + offset,
    source: "manual",
    action: "episode",
    seasonNumber: 1,
    episodeNumber: 12,
    undone: false,
  };
}

function labels(input: Frozen, completions = [completion()]) {
  return { version: 1, sha256: input.sha256, asOf: at + 5000, catalog: "historical", completions };
}

it("uses the latest ten distinct finishes even when the newest answer is missing", async () => {
  const input = freeze([original]);
  const all = Array.from({ length: 11 }, (_, i) => completion(201 + i, i));
  all.push(completion(999, 15));
  const result = await finished(input, labels(input, all));
  expect(result).toMatchObject({
    requested: 10,
    available: 12,
    selected: 10,
    cases: [
      { retrieval: "missingCatalog", rank: null },
      ...Array.from({ length: 9 }, () => ({ retrieval: "eligible" })),
    ],
    eligible: { count: 9 },
    withProfile: { count: 0, mrr: null },
  });
  expect(await finished(input, labels(input, all.toReversed()))).toEqual(result);
});

it("never reaches forward to first contact or back to find a nicer catalog", async () => {
  const input = freeze([
    original,
    { ...original, caseId: 2, cutoff: at + 1, candidates: [] },
    { ...original, caseId: 3, cutoff: at + 2 },
  ]);
  const result = await finished(
    input,
    labels(input, [
      { ...completion(202), firstContactAt: at, finishedAt: at + 3000 },
      { ...completion(203), firstContactAt: at + 2, finishedAt: at + 2000 },
      completion(),
    ]),
  );
  expect(result.cases).toMatchObject([
    { retrieval: "noSnapshot", rank: null },
    { retrieval: "missingCatalog", rank: null },
    { retrieval: "eligible" },
  ]);
});

it.each(["earlier input first", "later input first"])(
  "withholds a tied latest publication in either order (%s)",
  async (order) => {
    const early = { ...original, cutoff: at - 2, publishedAt: at, events: [] };
    const late = {
      ...original,
      caseId: 2,
      events: original.events.map((e) => ({ ...e, at: at - 1, family: 90 })),
    };
    const tied = order === "earlier input first" ? [early, late] : [late, early];
    const prior = { ...original, caseId: 3, cutoff: at - 3, library: [202] };
    const input = freeze([...tied, prior]);
    const result = await finished(input, labels(input, [completion(), completion(202, 1)]));
    expect(result.cases).toEqual([
      { retrieval: "excluded", rank: null },
      { retrieval: "ambiguousSnapshot", rank: null },
    ]);
    expect(result.eligible).toMatchObject({ count: 0, mrr: null });
  },
);

it("scores a unique publication after a tie and ignores ties at first contact", async () => {
  const input = freeze([
    { ...original, caseId: 2, cutoff: at - 1, candidates: [] },
    { ...original, caseId: 3, cutoff: at - 1, candidates: [] },
    original,
    { ...original, caseId: 4, cutoff: at + 1, candidates: [] },
    { ...original, caseId: 5, publishedAt: at + 1 },
  ]);
  expect((await finished(input, labels(input))).cases).toMatchObject([
    { retrieval: "eligible", pool: 12 },
  ]);
});

it("removes all test families, ungrouped evidence, aggregate context and relationship bonuses from training", async () => {
  const base = original.events[0];
  if (!base) throw Error("Missing signal");
  const training = { ...base, family: 90 };
  const clean = freeze([{ ...original, events: [training] }]);
  const contaminated = freeze([
    {
      ...original,
      events: [
        training,
        ...[1201, 1202, undefined].map((family, i) => ({
          ...base,
          key: String(i),
          family,
          weight: -1000,
        })),
      ],
      context: { "Tag: Quiet": -1000 },
      candidates: original.candidates.map((c) => ({ ...c, recommended: c.id !== 1 })),
    },
  ]);
  const test = [completion(), completion(202, 1)];
  const result = await finished(contaminated, labels(contaminated, test));
  const control = await finished(clean, labels(clean, test));
  expect(result.cases).toEqual(control.cases);
  expect(result.cases[1]).toMatchObject({ rank: 1 });
  expect(result.withProfile.count).toBe(2);
  const cold = freeze([original]);
  const neutral = await finished(cold, labels(cold));
  expect(neutral.cases[0]?.rank).not.toBe(1);
  expect(neutral.withProfile.count).toBe(0);
});

it("keeps exclusions, missing dates and incomplete coverage visible without claiming a win", async () => {
  const input = freeze([{ ...original, library: [201], dismissed: [2], sequels: [3], stale: [4] }]);
  const result = await finished(
    input,
    labels(
      input,
      [201, 202, 203, 204].map((id, i) => completion(id, i)),
    ),
  );
  expect(result.cases.map((c) => c.retrieval)).toEqual(["stale", "sequel", "excluded", "excluded"]);
  expect(result.eligible).toMatchObject({ count: 0, mrr: null });
  const none = await finished(input, { ...labels(input, []), catalog: "reconstructed" });
  expect(none).toMatchObject({
    selected: 0,
    verdict: "inconclusive",
    exploratory: true,
    cases: [],
  });
});

it("refuses mismatched, repeated, impossible and untrustworthy completions", async () => {
  const input = freeze([original]);
  const data = labels(input);
  for (const patch of [
    { source: "import" },
    { action: "season" },
    { seasonNumber: 0 },
    { undone: true },
    { firstContactAt: at + 3000 },
    { finishedAt: at + 5001 },
    { family: 0 },
    { title: "private" },
  ])
    await expect(
      finished(input, { ...data, completions: [{ ...completion(), ...patch }] }),
    ).rejects.toThrow();
  await expect(finished(input, { ...data, sha256: "0".repeat(64) })).rejects.toThrow();
  await expect(
    finished(input, labels(input, [completion(), completion(201, 5)])),
  ).rejects.toThrow();
});

it("runs offline from separate files and emits only anonymous ranks and totals", () => {
  const root = mkdtempSync(join(tmpdir(), "private-finish-"));
  const manifest = join(root, "catalog.json"),
    file = join(root, "answer.json");
  const input = freeze([{ ...original, caseId: 9876543 }]);
  const run = () =>
    spawnSync(
      process.execPath,
      [
        "node_modules/jiti/lib/jiti-cli.mjs",
        "scripts/eval-discover.ts",
        "--finished",
        manifest,
        file,
      ],
      { encoding: "utf8", timeout: 10000 },
    );
  try {
    writeFileSync(manifest, JSON.stringify(input), { mode: 0o600 });
    writeFileSync(file, JSON.stringify(labels(input)), { mode: 0o600 });
    chmodSync(file, 0o644);
    const exposed = run();
    expect(exposed.status).toBe(1);
    expect(exposed.stdout).toBe("");
    expect(exposed.stderr).not.toContain(root);
    chmodSync(file, 0o600);
    const first = run();
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toBe(run().stdout);
    expect(first.stdout + first.stderr).not.toMatch(
      /Quiet|caseId|9876543|tmdbId|family|private-finish|cutoff|finishedAt|[a-f0-9]{32}/,
    );
    expect(JSON.parse(first.stdout)).toMatchObject({ selected: 1, apiCalls: 0, costUsd: 0 });
    writeFileSync(file, "{}");
    const invalid = run();
    expect(invalid.status).toBe(1);
    expect(invalid.stdout).toBe("");
    expect(invalid.stderr).not.toContain(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it("never credits a series known to the Library before the declared first contact", async () => {
  const prior = { ...original, caseId: 2, cutoff: at - 100, library: [201], candidates: [] };
  const later = {
    ...original,
    events: original.events.map((e) => ({ ...e, at: at - 5, family: 88 })),
  };
  for (const input of [freeze([prior]), freeze([later, prior])]) {
    const result = await finished(input, labels(input));
    expect(result.cases).toEqual([{ retrieval: "excluded", rank: null }]);
    expect(result.eligible.count).toBe(0);
  }
});

it("refuses changes to a previously frozen profile even with the original label hash", async () => {
  const input = freeze([original]);
  const originalLabels = labels(input);
  const [row] = input.cases;
  if (!row) throw Error("Missing case");
  row.events = [];
  await expect(finished(input, originalLabels)).rejects.toThrow();
});

it("reports choice set sizes separately even when there is just one option", async () => {
  const input = freeze([
    original,
    { ...original, caseId: 2, cutoff: at + 2, candidates: original.candidates.slice(0, 1) },
  ]);
  const data = labels(input, [{ ...completion(), firstContactAt: at + 3 }, completion(202, 1)]);
  expect(await finished(input, data)).toMatchObject({
    cases: [
      { pool: 12, shown: 6 },
      { pool: 1, shown: 1, rank: 1 },
    ],
    pools: { small: { count: 1, mrr: 1 }, large: { count: 1 } },
  });
});

it("keeps a still-ranking issue out of pre-contact evidence", async () => {
  const input = freeze([{ ...original, publishedAt: at + 1 }]);
  expect((await finished(input, labels(input))).cases).toEqual([
    { retrieval: "noSnapshot", rank: null },
  ]);
});
