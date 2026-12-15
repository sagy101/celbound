import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { readEventFamilies } from "./event-families";
import { digest } from "./snapshot";

const evidence = { version: 1, verifiedAt: 100, tmdb: [[100, 5]], anilist: [[100, 6]] };
const mapping = new Map([
  [100, { tmdbId: 1100, season: 1 }],
  [101, { tmdbId: 1100, season: 2 }],
  [102, { tmdbId: 100, season: null }],
]);

function file(text = JSON.stringify(evidence)) {
  const root = mkdtempSync(join(tmpdir(), "event-families-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const path = join(root, "map.json");
  writeFileSync(path, text, { mode: 0o600 });
  return path;
}

it("keeps unconfigured captures compatible and hashes only parsed private assignments", () => {
  expect(readEventFamilies(undefined, 100, mapping)).toBeUndefined();
  expect(readEventFamilies("", 100, mapping)).toBeUndefined();
  const { anilist, ...rest } = evidence;
  const path = file(JSON.stringify({ anilist, ...rest }, null, 2));
  const result = readEventFamilies(path, 100, mapping);
  expect(result?.hash).toBe(digest(evidence));
  expect(JSON.stringify(result)).toBe(JSON.stringify({ hash: digest(evidence) }));
});

it("resolves each action in its own namespace without extending assignments across a crosswalk", () => {
  const result = readEventFamilies(file(), 100, mapping);
  expect(result?.family("library:100")).toBe(5);
  expect(result?.family("library:vote:100")).toBe(5);
  expect(result?.family("discover/add/100")).toBe(5);
  expect(result?.family("discover/dismiss/100")).toBe(6);
  for (const key of [
    "library:1100",
    "discover/dismiss/101",
    "discover/dismiss/102",
    "library:0100",
    "library:vote:100:1",
    "discover/add/1e2",
    "discover/dismiss/100\n",
    "library:+100",
    "library: 100",
    "library:100.0",
    "100",
    "first",
  ])
    expect(result?.family(key)).toBeUndefined();
});

it("checks aliases against one another and explicit series while allowing independent releases", () => {
  const anilist = [
    [100, 6],
    [101, 6],
    [999, 5],
  ];
  const read = (tmdb: number[][], aliases = anilist) =>
    readEventFamilies(file(JSON.stringify({ ...evidence, tmdb, anilist: aliases })), 101, mapping);
  expect(read([[1100, 6]])?.family("discover/dismiss/999")).toBe(5);
  expect(() => read([[1100, 7]])).toThrow();
  expect(() =>
    read(
      [],
      [
        [100, 6],
        [101, 7],
      ],
    ),
  ).toThrow();
});

it("requires strict positive safe pairs, unique source IDs and bounded evidence at cutoff", () => {
  const many = Array.from({ length: 4097 }, (_, i) => [i + 1, 9]);
  for (const change of [
    { version: 2 },
    { verifiedAt: -1 },
    { verifiedAt: 0.5 },
    { verifiedAt: 101 },
    { note: "extra" },
    { tmdb: [[0, 5]] },
    { tmdb: [[100, -1]] },
    { tmdb: [[100, 5, 6]] },
    {
      tmdb: [
        [100, 5],
        [100, 5],
      ],
    },
    {
      anilist: [
        [100, 6],
        [100, 7],
      ],
    },
    { anilist: [[100, Number.MAX_SAFE_INTEGER + 1]] },
    { anilist: [["100", 5]] },
    { tmdb: many },
    { anilist: many },
  ])
    expect(() =>
      readEventFamilies(file(JSON.stringify({ ...evidence, ...change })), 100, mapping),
    ).toThrow();
});

it("rejects relative, public, linked and oversized input files", () => {
  const path = file();
  expect(() => readEventFamilies(relative(process.cwd(), path), 100, mapping)).toThrow();
  symlinkSync(path, path + ".link");
  expect(() => readEventFamilies(path + ".link", 100, mapping)).toThrow();
  chmodSync(path, 0o644);
  expect(() => readEventFamilies(path, 100, mapping)).toThrow();
  const large = file(JSON.stringify(evidence).padEnd(256 * 1024 + 1));
  expect(() => readEventFamilies(large, 100, mapping)).toThrow();
});
