import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { updateProfile } from "../../../domain/taste/profile";
import { parseLineup } from "../../../integrations/anilist/client";
import fall from "../../../../tests/fixtures/discover/fall.json";
import { compareInputs, comparisonBallots } from "./inputs";
import { captureEdition } from "./edition-snapshot";
import { digest, freeze } from "./snapshot";
import { caseFile, pendingName, readCapture, windowName } from "./pilot-window";
import { sample } from "./synthetic";
import { storePilot } from "./pilot-store";

function directory() {
  const dir = mkdtempSync(join(tmpdir(), "pilot-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}
function series(id: number, genre: string) {
  const base = parseLineup(fall).media[0];
  if (!base) throw Error("No fixture");
  return {
    ...base,
    id,
    genres: [genre],
    features: { ["Genre: " + genre]: 1 },
    popularity: 10000,
    quality: 70,
  };
}
it("keeps the offered alias, sequel reservation, missing mapping and exact source category", async () => {
  const dir = directory();
  const [a, b] = [series(2, "A"), series(3, "Z")];
  const s = {
    publishedAt: 3000,
    catalog: [series(1, "Other"), a, series(4, "D"), series(5, "E"), b],
    mapping: new Map([1, 2, 3, 4].map((id) => [id, { tmdbId: id === 1 ? 2 : id, season: id }])),
    reserved: new Set([4]),
    library: [],
    dismissed: new Set([1]),
    stale: [],
    pool: [
      { ...a, recommendedBy: "Secret favourite" },
      { ...b, recommendedBy: "Favourite" },
    ],
    connections: new Map<number, "caught-up" | "finished">([
      [2, "caught-up"],
      [3, "finished"],
    ]),
    context: { "Genre: Z": 1 },
    profile: updateProfile(undefined, [], 2000),
    weights: { "Genre: Z": 1 },
  };
  await captureEdition(dir, s);
  const file = readdirSync(dir).find((name) => caseFile.test(name));
  if (!file) throw Error("Missing capture");
  const text = readFileSync(join(dir, file), "utf8");
  expect(text).not.toContain("favourite");
  const frozen = readCapture(text);
  expect(frozen.cases[0]).toMatchObject({
    sequels: [4],
    dismissed: [1],
    candidates: [
      { id: 2, connection: "caught-up" },
      { id: 4, connection: "none" },
      { id: 5, tmdbId: null },
      { id: 3, connection: "finished" },
    ],
  });
  expect(frozen.slots[0]?.toSorted()).toEqual([2, 3]);
});

it("skips an Undo that changes the live order by a rounding tie, without emitting private data", async () => {
  const day = 86400000;
  const dir = directory();
  const a = series(2, "A"),
    z = series(1, "Z");
  const first = {
    key: "library:10",
    at: day,
    features: { ...a.features, ...z.features },
    weight: 1,
  };
  const other = { key: "library:11", at: 2 * day, features: a.features, weight: 1 };
  const original = updateProfile(undefined, [first], day);
  const edited = updateProfile(original, [other], 2 * day);
  const profile = updateProfile(edited, [{ ...other, weight: 0 }], 3 * day);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    await captureEdition(dir, {
      publishedAt: 3 * day,
      catalog: [a, z],
      pool: [a, z].map((c) => ({ ...c, recommendedBy: null })),
      mapping: new Map([a, z].map((c) => [c.id, { tmdbId: c.id, season: 1 }])),
      reserved: new Set(),
      connections: new Map(),
      dismissed: new Set(),
      library: [],
      stale: [],
      profile,
      context: {},
      weights: profile.weights,
    });
    const files = readdirSync(dir);
    expect(files.filter((file) => caseFile.test(file))).toEqual([]);
    expect(files).toHaveLength(1);
    expect(readFileSync(join(dir, files[0] ?? ""), "utf8").trim()).toBe("{}");
    expect(warn).toHaveBeenCalledExactlyOnceWith("Discover pilot snapshot unavailable");
  } finally {
    warn.mockRestore();
  }
});

function publication(n: number, at = n) {
  const snapshot = sample();
  const saved = freeze([{ ...snapshot, caseId: at + 1, publishedAt: snapshot.cutoff + at }]);
  return {
    key: digest([n]),
    signature: digest([n]),
    saved,
    mappings: new Map(
      snapshot.candidates.flatMap((c) => (c.tmdbId === null ? [] : [[c.id, c.tmdbId] as const])),
    ),
  };
}

it("publishes only complete owner files and stops at twenty distinct cases", () => {
  const dir = directory();
  const first = publication(1);
  storePilot(dir, first);
  storePilot(dir, publication(1, 2));
  for (let i = 2; i <= 25; i++) storePilot(dir, publication(i, i + 1));
  const files = readdirSync(dir);
  expect(files).toHaveLength(21);
  expect(files).toContain(windowName);
  for (let i = 1; i <= 20; i++) {
    const p = i === 1 ? first : publication(i, i + 1);
    expect(readCapture(readFileSync(join(dir, "case-" + p.key + ".json"), "utf8"))).toEqual(
      p.saved,
    );
  }
});
it("rejects a shared directory and a linked worktree even through an outside link", () => {
  const dir = directory();
  const sub = join(dir, "repo");
  mkdirSync(sub, { mode: 0o700 });
  writeFileSync(join(sub, ".git"), "gitdir: elsewhere");
  const link = join(dir, "outside");
  symlinkSync(sub, link);
  const save = (root: string) => {
    storePilot(root, publication(1));
  };
  expect(() => {
    save(link);
  }).toThrow(/private/i);
  chmodSync(dir, 0o750);
  expect(() => {
    save(dir);
  }).toThrow(/private/i);
});

it("never competes for the last slot or removes another publisher's claim", () => {
  const dir = directory();
  const lock = join(dir, pendingName);
  writeFileSync(lock, "other writer");
  expect(() => {
    storePilot(dir, publication(1));
  }).toThrow();
  expect(readFileSync(lock, "utf8")).toBe("other writer");
  expect(readdirSync(dir)).toContain(pendingName);
});

it("a later visit leaves a full pilot alone even when another reader holds the claim", () => {
  const dir = directory();
  for (let i = 1; i <= 20; i++) storePilot(dir, publication(i));
  const before = readdirSync(dir);
  const claim = join(dir, pendingName);
  writeFileSync(claim, "active writer", { mode: 0o600 });
  storePilot(dir, publication(21));
  const old = join(dir, "case-prior.json");
  renameSync(join(dir, windowName), old);
  storePilot(dir, publication(22));
  renameSync(old, join(dir, windowName));
  expect(readFileSync(claim, "utf8")).toBe("active writer");
  expect(readdirSync(dir).filter((file) => file !== pendingName)).toEqual(before);
});

it("counts only independent families in the private replay and withholds a changed map", async () => {
  const day = 86400000;
  const cutoff = 400 * day;
  const a = series(1, "A");
  const b = series(2, "B");
  const profile = updateProfile(
    undefined,
    [
      { key: "library:9011", weight: 4, at: 200 * day, features: a.features },
      { key: "library:vote:9012", weight: 5, at: 210 * day, features: a.features },
      { key: "discover/add/9013", weight: 1, at: 380 * day, features: a.features },
      { key: "discover/dismiss/9011", weight: -2, at: 390 * day, features: a.features },
      { key: "library:vote:9013", weight: 5, at: 391 * day, features: a.features },
      { key: "library:9014", weight: 1, at: 392 * day, features: b.features },
      { key: "library:vote:9011", weight: 0, at: 393 * day, features: a.features },
    ],
    cutoff,
  );
  const publication = {
    profile,
    publishedAt: cutoff + 1,
    catalog: [a, b],
    mapping: new Map([1, 2].map((id) => [id, { tmdbId: id, season: 1 }])),
    reserved: new Set<number>(),
    library: [],
    dismissed: new Set<number>(),
    stale: [],
    pool: [a, b].map((item) => ({ ...item, recommendedBy: null })),
    connections: new Map<number, "finished">(),
    context: {},
    weights: profile.weights,
  };
  const source = directory();
  const families = join(directory(), "families.json");
  writeFileSync(
    families,
    JSON.stringify({
      version: 1,
      verifiedAt: cutoff,
      tmdb: [
        [9011, 71],
        [9012, 72],
        [9013, 71],
      ],
      anilist: [[9011, 73]],
    }),
    { mode: 0o600 },
  );
  const read = (dir: string) => {
    const file = readdirSync(dir).find((name) => caseFile.test(name));
    if (!file) throw Error("Missing pilot capture");
    const contents = readFileSync(join(dir, file), "utf8");
    expect(contents).not.toMatch(/library:|discover\//);
    return readCapture(contents);
  };
  const baseline = directory();
  await captureEdition(baseline, publication);
  await captureEdition(source, publication, families);
  const before = read(baseline);
  const after = read(source);
  expect(before.cases[0]?.events.every((e) => e.family === undefined)).toBe(true);
  expect(after.cases[0]?.events.map((e) => e.family)).toEqual([
    71,
    72,
    71,
    73,
    71,
    undefined,
    undefined,
  ]);
  const [old] = await comparisonBallots(before);
  const [current] = await comparisonBallots(after);
  expect(current?.input).toEqual(old?.input);
  expect(current?.taste()).toContainEqual(
    expect.objectContaining({ trait: "Genre: A", support: "medium", trend: "falling" }),
  );
  expect(await compareInputs(after)).toMatchObject({
    apiCalls: 0,
    cases: [
      {
        evidence: {
          completeSupport: 1,
          completeTrend: 1,
          supportWithMissingFamily: 1,
          trendWithMissingFamily: 1,
        },
      },
    ],
  });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    // A review made during the ranking wait misses the earlier profile cutoff.
    const late = directory();
    const pending = join(directory(), "late.json");
    writeFileSync(
      pending,
      JSON.stringify({ version: 1, verifiedAt: cutoff + 1, tmdb: [[9011, 71]], anilist: [] }),
      { mode: 0o600 },
    );
    await captureEdition(late, publication, pending);
    expect(readdirSync(late)).not.toContain(windowName);
    expect(warn).toHaveBeenCalledWith("Discover pilot snapshot unavailable");
    await captureEdition(source, { ...publication, publishedAt: cutoff + 2 });
    expect(readdirSync(source)).not.toContain(windowName);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(families);
  } finally {
    warn.mockRestore();
  }
});
