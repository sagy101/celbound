import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { freeze, windowMs, type Snapshot } from "./snapshot";
import { z } from "zod";
import { checkSplit } from "./split";
import { sample } from "./synthetic";

const early = { ...sample(), publishedAt: sample().cutoff + 5000 };
const late = {
  ...sample(),
  caseId: 2,
  cutoff: early.publishedAt + windowMs + 1,
  candidates: early.candidates.map((c) => ({ ...c, id: c.id + 100, tmdbId: c.id + 300 })),
};
const unrelated = [...early.candidates, ...late.candidates].map((c) => ({
  id: c.id,
  family: 500 + c.id,
}));

const development = freeze([early]);
function check(cases: Snapshot[], families?: typeof unrelated, training = development) {
  const confirmation = freeze(cases);
  return checkSplit(
    training,
    confirmation,
    families &&
      JSON.stringify({
        version: 1,
        development: training.sha256,
        confirmation: confirmation.sha256,
        families,
      }),
  );
}

function splitFixture() {
  const confirmation = freeze([late]);
  const dir = mkdtempSync(join(tmpdir(), "split-check-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function save(name: string, value: object) {
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
    return path;
  }
  const dev = save("dev", development);
  const hold = save("hold", confirmation);
  function run(file: string) {
    return spawnSync(
      process.execPath,
      [
        "node_modules/jiti/lib/jiti-cli.mjs",
        "scripts/eval-discover.ts",
        "--check-split",
        dev,
        hold,
        file,
      ],
      { encoding: "utf8", env: {}, timeout: 10000 },
    );
  }
  const mapping = {
    version: 1,
    development: development.sha256,
    confirmation: confirmation.sha256,
    families: unrelated,
  };
  return { run, save, mapping, path: save("map", mapping) };
}

it("prints only aggregates for a private split mapping", async () => {
  const { run, path } = splitFixture();
  const result = run(path);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).not.toMatch(/Quiet|first|tmdbId|cutoff|events|501/);
  expect(z.json().parse(JSON.parse(result.stdout))).toEqual(await check([late], unrelated));
});

it.each(["public mapping", "extra labels", "mismatched sample"])(
  "rejects an invalid split mapping (%s)",
  (fault) => {
    const { run, save, mapping, path } = splitFixture();
    let file = path;
    if (fault === "public mapping") chmodSync(path, 0o644);
    if (fault === "extra labels") file = save("labels", { ...mapping, outcomes: [] });
    if (fault === "mismatched sample")
      file = save("other", { ...mapping, confirmation: development.sha256 });
    const failure = run(file);
    expect(failure.status).toBe(1);
    expect(failure.stderr).not.toMatch(/split-check-|Quiet|first|tmdbId/);
    expect(failure.stdout).toBe("");
  },
);

it("only reports separation after independent family coverage and a full development window", async () => {
  expect(await check([late])).toMatchObject({ status: "unresolved", missingFamilies: 24 });
  expect(await check([late], unrelated)).toMatchObject({
    status: "separate",
    afterFollowUp: true,
    missingFamilies: 0,
  });
  const tied = { ...late, cutoff: late.cutoff - 1, publishedAt: late.cutoff + 5000 };
  expect(await check([tied], unrelated)).toMatchObject({ status: "overlap", afterFollowUp: false });
});
it("counts overlap through aliases, stale slots, and excluded candidates without consulting outcomes", async () => {
  const copy = {
    ...late,
    caseId: early.caseId,
    candidates: early.candidates.map((c) => ({ ...c, id: 100 + c.id })),
    stale: late.candidates.map((c) => c.id),
  };
  expect(await check([copy])).toMatchObject({
    status: "overlap",
    shared: { cases: 1, releases: 0, series: 12, ballots: 1 },
    confirmation: { eligible: 1, noAvailableSlots: 1 },
  });
  const [release] = early.candidates;
  if (!release) throw Error("Missing title");
  const hidden = {
    ...late,
    candidates: [...late.candidates, { ...release, tmdbId: null }],
    dismissed: [1],
  };
  expect(await check([hidden])).toMatchObject({
    status: "overlap",
    shared: { releases: 1, series: 0, ballots: 0 },
  });
});
it("flags different seasons of one family and rejects repeated assignments", async () => {
  const related = unrelated.map((c) => (c.id === 101 ? { ...c, family: 501 } : c));
  expect(await check([late], related)).toMatchObject({
    status: "overlap",
    shared: { families: 1, releases: 0, series: 0 },
  });
  await expect(check([late], unrelated.concat(unrelated))).rejects.toThrow(/Repeated/);
});

it("requires consistent catalog and family identities even within one sample", async () => {
  const alias = {
    ...late,
    caseId: 3,
    candidates: late.candidates.map((c) => (c.id === 101 ? { ...c, id: 901 } : c)),
  };
  const remap = {
    ...late,
    caseId: 3,
    candidates: late.candidates.map((c) => (c.id === 101 ? { ...c, tmdbId: 901 } : c)),
  };
  expect(await check([late, alias], [...unrelated, { id: 901, family: 601 }])).toMatchObject({
    status: "separate",
  });
  await expect(check([late, alias], [...unrelated, { id: 901, family: 999 }])).rejects.toThrow(
    /Conflicting/,
  );
  await expect(check([late, remap], unrelated)).rejects.toThrow(/Conflicting/);
});
it("keeps an entirely unavailable or cold comparison unresolved", async () => {
  const stale = late.candidates.map((c) => c.id);
  expect(await check([{ ...late, stale }], unrelated)).toMatchObject({
    status: "unresolved",
    confirmation: { noAvailableSlots: 1 },
  });
  expect(await check([{ ...late, events: [] }], unrelated)).toMatchObject({
    status: "unresolved",
    confirmation: { eligible: 0 },
  });
});

it.each(["development", "confirmation"])(
  "rejects conflicting simultaneous editions in %s in either order",
  async (group) => {
    const first = group === "development" ? early : { ...late, publishedAt: late.cutoff + 5000 };
    const [lead] = first.candidates;
    if (!lead) throw Error("Missing title");
    const copy = { ...first, caseId: 3, cutoff: first.cutoff + 1 };
    const changed = { ...copy, context: { "Tag: Quiet": -4 } };
    const filtered = { ...copy, stale: [lead.id] };
    // A different eligible edition between the two copies must not hide a tie.
    const other = { ...first, caseId: 4, publishedAt: first.publishedAt - 1 };
    const inspect = (cases: Snapshot[]) =>
      group === "development" ? check([late], unrelated, freeze(cases)) : check(cases, unrelated);
    for (const variation of [changed, filtered, { ...copy, events: [] }]) {
      const cases = [first, other, variation];
      for (const order of [cases, cases.toReversed()])
        await expect(inspect(order)).rejects.toThrow(/publication time/);
    }
  },
);

it("compares the complete publishable set, preserving equivalent aliases and later changes", async () => {
  const candidates = [0, 100, 200].flatMap((offset) =>
    late.candidates.map((c) => ({ ...c, id: c.id + offset, tmdbId: c.id + offset + 500 })),
  );
  const full = { ...late, candidates };
  const slots = freeze([full]).slots[0];
  const outside = candidates.find((c) => !slots?.includes(c.id));
  if (!outside) throw Error("Missing off-ballot title");
  const alias = {
    ...full,
    caseId: 3,
    candidates: candidates.map((c) => ({ ...c, id: c.id + 1000 })),
  };
  const families = [
    ...unrelated.slice(0, early.candidates.length),
    ...[...full.candidates, ...alias.candidates].map((c) => ({ id: c.id, family: c.tmdbId })),
  ];
  const held = { ...full, stale: [outside.id] };
  const same = { ...alias, stale: [outside.id + 1000] };
  expect(await check([held, same], families)).toMatchObject({
    status: "separate",
    confirmation: { eligible: 2, distinct: 1 },
  });
  await expect(check([held, alias], families)).rejects.toThrow(/publication time/);
  const later = { ...alias, publishedAt: late.cutoff + 1, context: { "Tag: Quiet": -4 } };
  expect(await check([held, later], families)).toMatchObject({
    status: "separate",
    confirmation: { eligible: 2, distinct: 2 },
  });
});

it("distinguishes a skipped publication that can receive the same start from an unrelated one", async () => {
  const lone = { ...late, caseId: 3, candidates: late.candidates.slice(0, 1) };
  const separate = { ...late, candidates: late.candidates.slice(1) };
  await expect(check([late, lone], unrelated)).rejects.toThrow(/publication time/);
  expect(await check([lone, separate], unrelated)).toMatchObject({
    status: "separate",
    confirmation: { editions: 2, eligible: 1, distinct: 1 },
  });
});

it.each(["genre", "popularity", "relevance", "context"])(
  "refuses conflicting %s at a shared publication even with the same deployed ballot",
  async (kind) => {
    const changed: Snapshot = { ...structuredClone(late), caseId: 3 };
    const [lead] = changed.candidates;
    if (!lead) throw Error("Missing candidate");
    if (kind === "genre") {
      for (const c of changed.candidates.slice(0, 3)) c.genres = ["Shared"];
    } else if (kind === "popularity") lead.popularity++;
    else if (kind === "relevance") lead.features["Tag: Quiet"] = 0.9;
    else changed.context = { "Tag: Quiet": -0.01 };
    expect(freeze([changed]).slots).toEqual(freeze([late]).slots);
    for (const cases of [
      [late, changed],
      [changed, late],
    ])
      await expect(check(cases, unrelated)).rejects.toThrow(/publication time/);
  },
);

it("keeps equivalent aliases through clock drift but rejects a changed popularity tie", async () => {
  const first = { ...late, publishedAt: late.cutoff + 5 };
  const alias = {
    ...first,
    caseId: 3,
    cutoff: late.cutoff + 1,
    candidates: first.candidates.map((c) => (c.id === 101 ? { ...c, id: 901 } : c)).toReversed(),
  };
  const families = [...unrelated, { id: 901, family: 601 }];
  expect(await check([first, alias], families)).toMatchObject({ status: "separate" });
  const tie = (s: Snapshot) => ({
    ...s,
    candidates: s.candidates.map((c) => (c.tmdbId === 301 ? { ...c, popularity: 600 } : c)),
  });
  await expect(check([tie(first), tie(alias)], families)).rejects.toThrow(/publication time/);
});

it("detects a changed ID tie-break after the similarity penalty even with identical slots", async () => {
  const edition = (caseId: number, id: number) => ({
    ...late,
    caseId,
    candidates: late.candidates
      .slice(0, 10)
      .map((c) =>
        c.id === 103
          ? { ...c, id, features: { "Tag: Quiet": 0.6, "Tag: 2": 0.4, "Tag: 3a": 0.4 } }
          : c,
      ),
  });
  const first = edition(2, 103);
  const alias = edition(3, 901);
  // With ascending canonical priority, #3 loses 0.3 for matching #1.
  // It ties #4 at 2.1, so changing the release ID reverses those two picks.
  const families = [...unrelated.filter((c) => c.id <= 110), { id: 901, family: 603 }];
  await expect(check([first, alias], families)).rejects.toThrow(/publication time/);
});

it("catches contradictory family support before a confirmation label can pick the winner", async () => {
  const family = { ...late, caseId: 3, events: late.events.map((e) => ({ ...e, family: 99 })) };
  for (const order of [
    [late, family],
    [family, late],
  ]) {
    await expect(check(order, unrelated)).rejects.toThrow(/publication time/);
  }
  expect(await check([late, { ...family, cutoff: family.cutoff + 1 }], unrelated)).toMatchObject({
    status: "separate",
  });
});

it.each([true, false])(
  "keeps equivalent legacy recommendation links when linked is %s",
  async (recommended) => {
    const current = { ...late, candidates: late.candidates.map((c) => ({ ...c, recommended })) };
    const explicit: Snapshot = {
      ...current,
      caseId: 3,
      candidates: current.candidates.map((c) => ({
        ...c,
        connection: recommended ? "unknown" : "none",
      })),
    };
    expect(await check([current, explicit], unrelated)).toMatchObject({ status: "separate" });
  },
);

it.each([2, 3])(
  "keeps a %i-slot alias when even maximum similarity cannot tie two priority scores",
  async (n) => {
    const first = {
      ...late,
      candidates: late.candidates.slice(0, n).map((c) => ({ ...c, features: { "Tag: Quiet": 1 } })),
    };
    const second = {
      ...first,
      caseId: 3,
      candidates: first.candidates.map((c) => (c.id === 101 ? { ...c, id: 901 } : c)),
    };
    expect(await check([first, second], [...unrelated, { id: 901, family: 601 }])).toMatchObject({
      status: "separate",
    });
  },
);
