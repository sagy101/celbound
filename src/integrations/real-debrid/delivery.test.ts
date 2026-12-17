import { expect, it, vi } from "vitest";
import { rankPreparation } from "../../domain/playback/selection";
import type { VideoCandidate } from "../../lib/cinema";
import { readyChoices } from "./delivery";
import type { Api } from "./transport";

const signal = new AbortController().signal;
const candidates: VideoCandidate[] = ["a", "b", "c", "d"].map((letter, i) => ({
  hash: letter.repeat(40),
  fileIndex: 0,
  filename: "Sky.Courier.2024.S01E02.mp4",
  bytes: 1000 + i,
  seeders: null,
  observedAt: null,
  reportedSeeders: 25 - i,
}));
const inventory = candidates.map(({ hash }, index) => ({
  hash,
  id: String(index),
  status: "downloaded",
}));
const [first, second, third, fourth] = candidates;
if (!first || !second || !third || !fourth) throw Error("Expected four options");

function fixture(
  rows = inventory,
  total: string | null = String(rows.length),
  packs: string[] = [],
) {
  const calls: string[] = [];
  const api: Api = (operation, path, schema, fields) => {
    expect(operation).toBe(signal);
    expect(fields).toBeUndefined();
    calls.push(path);
    if (path === "torrents?limit=5000") return Promise.resolve({ data: schema.parse(rows), total });
    const row = rows.find(({ id }) => path === "torrents/info/" + id);
    const source = candidates.find(({ hash }) => hash === row?.hash);
    if (!row || !source) throw Error("Unexpected detail read");
    const files = [{ id: 1, path: "/" + source.filename, bytes: source.bytes, selected: 1 }];
    if (packs.includes(row.id))
      files.push({ id: 2, path: "/Sibling.mp4", bytes: 900, selected: 0 });
    return Promise.resolve({
      data: schema.parse({
        ...row,
        files,
        progress: 100,
        links: ["https://real-debrid.com/d/test"],
      }),
      total: null,
    });
  };
  return { api, calls, excluded: new Set<string>() };
}

it("prevents three rejected packs from displacing the fourth standalone preparation", async () => {
  const { api, calls, excluded } = fixture(inventory.slice(0, 3), "3", ["0", "1", "2"]);
  expect(await readyChoices(api, signal, candidates, excluded)).toEqual([]);
  expect(calls).toEqual([
    "torrents?limit=5000",
    "torrents/info/0",
    "torrents/info/1",
    "torrents/info/2",
  ]);
  expect(excluded).toEqual(new Set([first.hash, second.hash, third.hash]));
  expect(
    rankPreparation(
      candidates.filter((c) => !excluded.has(c.hash)),
      Date.now(),
    ),
  ).toEqual([fourth]);
});

it("preserves ready results and leaves a fourth uninspected transfer undecided", async () => {
  const { api, calls, excluded } = fixture(inventory, "4", ["1"]);
  expect(await readyChoices(api, signal, candidates, excluded)).toEqual([first, third]);
  expect(excluded).toEqual(new Set([second.hash]));
  expect(calls).toHaveLength(4);
});

it("retains active and owned waiting transfers, excluding foreign waits and failed rows", async () => {
  const rows = inventory.map((r, i) => ({
    ...r,
    status: i === 3 ? "error" : i === 2 ? "downloading" : "waiting_files_selection",
  }));
  const owns = vi.fn((id: string, hash: string) => id === "1" && hash === second.hash);
  const { api, calls, excluded } = fixture(rows);
  expect(await readyChoices(api, signal, candidates, excluded, owns)).toEqual([]);
  expect(owns.mock.calls).toEqual([
    ["0", first.hash],
    ["1", second.hash],
  ]);
  expect(excluded).toEqual(new Set([first.hash, fourth.hash]));
  expect(calls).toEqual(["torrents?limit=5000"]);
});

it.each(["magnet_conversion", "queued", "downloading", "compressing", "uploading"])(
  "retains a unique %s transfer without granting foreign file selection",
  async (status) => {
    const rows = inventory
      .slice(0, 2)
      .map((row, i) => ({ ...row, status: i ? status : "waiting_files_selection" }));
    const { api, excluded } = fixture(rows);
    expect(await readyChoices(api, signal, candidates, excluded)).toEqual([]);
    expect(excluded).toEqual(new Set([first.hash]));
  },
);

it("excludes ambiguous hashes independently of which transfer appeared first", async () => {
  const pair = [
    { id: "1", hash: first.hash, status: "downloaded" },
    { id: "2", hash: first.hash, status: "queued" },
  ];
  for (const rows of [pair, pair.toReversed()]) {
    const { api, calls, excluded } = fixture(rows);
    expect(await readyChoices(api, signal, candidates, excluded)).toEqual([]);
    expect(excluded).toEqual(new Set([first.hash]));
    expect(calls).toEqual(["torrents?limit=5000"]);
  }
});

it.each([null, "4"])(
  "leaves ready playback unchanged when the account count is incomplete (%s)",
  async (total) => {
    const { api, excluded } = fixture(inventory.slice(0, 1), total);
    expect(await readyChoices(api, signal, candidates, excluded)).toEqual([first]);
    expect(excluded).toEqual(new Set(candidates.map((file) => file.hash)));
  },
);

it("withholds all preparations if an account transfer ID repeats", async () => {
  const rows = inventory.slice(0, 2).map((row) => ({ ...row, id: "same" }));
  const { api, calls, excluded } = fixture(rows);
  expect(await readyChoices(api, signal, candidates, excluded)).toEqual([]);
  expect(excluded).toEqual(new Set(candidates.map((file) => file.hash)));
  expect(calls).toEqual(["torrents?limit=5000"]);
});

it("withholds preparation at the full inventory limit", async () => {
  const rows = Array.from({ length: 5000 }, (_, id) => ({
    hash: id.toString(16).padStart(40, "0"),
    id: String(id),
    status: "downloaded",
  }));
  const { api, excluded } = fixture(rows);
  expect(await readyChoices(api, signal, candidates, excluded)).toEqual([]);
  expect(excluded).toEqual(new Set(candidates.map((file) => file.hash)));
});
