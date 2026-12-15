import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  outputDirectory,
  publishSnapshot,
  readPrivateKey,
} from "../integrations/myepisodes/private-files.ts";
import { getSnapshot } from "../integrations/myepisodes/snapshot.ts";
import { previewHistory } from "../features/import/history.ts";
import { openDatabase } from "../db/client.ts";

it("privately publishes both outputs for a MyEpisodes-only import and withholds CSVs on discrepancies", async () => {
  const dir = mkdtempSync(join(tmpdir(), "snapshot-test-"));
  try {
    const key = join(dir, "key");
    writeFileSync(key, "myeps_fixture\n", { mode: 0o600 });
    expect(readPrivateKey(key)).toBe("myeps_fixture");
    chmodSync(key, 0o640);
    expect(() => readPrivateKey(key)).toThrow(/owner-only/);
    const link = join(dir, "ref");
    symlinkSync(key, link);
    expect(() => readPrivateKey(link)).toThrow();
    chmodSync(key, 0o600);
    writeFileSync(key, "fixture\nheader injection");
    expect(() => readPrivateKey(key)).toThrow(/Invalid/);
    expect(() => outputDirectory(import.meta.dirname)).toThrow(/outside/);
    const out = outputDirectory(join(dir, "result"));
    const pages = [
      [{ showid: 4, showname: "Ink", ignored: true, counts: { watched: 1 } }],
      [
        {
          showid: 4,
          season: 1,
          episode: 1,
          name: null,
          airdate: "1970-01-01",
          watched: true,
          ignored: true,
        },
      ],
    ];
    const snapshot = await getSnapshot(
      "myeps_fixture",
      () =>
        Promise.resolve(
          Response.json({ data: pages.shift(), meta: { offset: 0, limit: 200, has_more: false } }),
        ),
      () => Promise.resolve(),
    );
    expect(snapshot.report.complete).toBe(true);
    publishSnapshot(out, snapshot);
    expect(statSync(out).mode & 0o777).toBe(0o700);
    expect(statSync(join(out, "episodes.csv")).mode & 0o777).toBe(0o600);
    expect(() => outputDirectory(out)).toThrow(/exists/);
    expect(() => {
      publishSnapshot(out, snapshot);
    }).toThrow();
    const db = openDatabase(join(dir, "db"));
    try {
      expect(
        previewHistory(db, {
          shows: readFileSync(join(out, "shows.csv"), "utf8"),
          episodes: readFileSync(join(out, "episodes.csv"), "utf8"),
        }).total,
      ).toBe(2);
    } finally {
      db.$client.close();
    }
    const rejected = outputDirectory(join(dir, "rejected"));
    publishSnapshot(rejected, {
      report: { ...snapshot.report, complete: false },
      showsCsv: null,
      episodesCsv: null,
    });
    expect(readdirSync(rejected)).toEqual(["reconciliation.json"]);
    expect(existsSync(join(out, "shows.csv"))).toBe(true);

    // A long snapshot can finish after the destination becomes a worktree.
    const delayed = outputDirectory(join(dir, "delayed"));
    writeFileSync(join(dir, ".git"), "gitdir: ../metadata\n");
    expect(() => {
      publishSnapshot(delayed, snapshot);
    }).toThrow(/outside/);
    expect(existsSync(delayed)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
