import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDatabase } from "../../db/client.ts";
import { episodes, kv, shows, watchStates } from "../../db/schema.ts";
import { applyHistory, previewHistory } from "./history.ts";

let dir: string;
let db: ReturnType<typeof openDatabase>;
function seedShow(tmdbId: number, name: string) {
  db.insert(shows)
    .values({
      tmdbId,
      name,
      originalName: name,
      overview: "",
      tmdbStatus: "Ended",
      genres: [],
      networks: [],
      addedAt: "2020",
      refreshedAt: "2020",
      lastActivityAt: "2020",
    })
    .run();
}
function seedEpisode(
  tmdbId: number,
  episodeNumber: number,
  name: string,
  seasonNumber = 1,
  active = true,
) {
  db.insert(episodes)
    .values({
      tmdbId,
      showId: 1,
      seasonNumber,
      episodeNumber,
      name,
      active,
      airDate: episodeNumber === 2 ? "2020-06-19" : "2020-06-12",
    })
    .run();
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "history-"));
  db = openDatabase(dir);
  seedShow(1, 'Echo, "Again"');
  seedEpisode(11, 1, "One");
  seedEpisode(12, 2, "Two");
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
});

const name = '"Echo, ""Again"""';
const crHeader = "showname,season,episode,fully_watched,playhead,duration";
const files = {
  shows: "\uFEFFshowname,ignored\r\n" + name + ",1\r\n",
  episodes:
    "showname,season,episode,status,name,airdate\n" +
    name +
    ",01,01,1,One,2020-06-12 01:00:00\n" +
    name +
    ",1,2,0,Two,\n",
  crunchyroll:
    crHeader +
    ",airdate\n" +
    [
      name + ",1,1,,90,100,2020-06-12",
      name + ",1,2,,89,100,2020-06-19",
      name + ",1,2,false,100,100,2020-06-19",
      name + ",1,2,true,,,2020-06-19",
    ].join("\n"),
};
function snapshot() {
  return [
    db.select().from(shows).all(),
    db.select().from(watchStates).all(),
    db.select().from(kv).all(),
  ];
}
it("previews every row without writes, applies deduplicated marks, and preserves subsequent manual edits", () => {
  const initial = snapshot();
  const preview = previewHistory(db, files);
  expect(preview.total).toBe(7);
  expect(preview.totals).toEqual({ ready: 3, unchanged: 1, skipped: 3, unresolved: 0, ignored: 0 });
  expect(preview.applied).toBe(0);
  expect(snapshot()).toEqual(initial);
  expect(applyHistory(db, files).applied).toBe(3);
  expect(db.select().from(watchStates).all()).toMatchObject([
    { episodeId: 11, source: "import" },
    { episodeId: 12, source: "crunchyroll" },
  ]);
  expect(db.select().from(shows).get()?.manualStatus).toBe("dropped");
  const first = snapshot();
  expect(applyHistory(db, files).applied).toBe(0);
  expect(snapshot()).toEqual(first);
  db.update(watchStates).set({ watched: false, source: "manual", changedAt: "2030" }).run();
  db.update(shows).set({ manualStatus: null }).run();
  const manual = snapshot();
  expect(applyHistory(db, files).applied).toBe(0);
  expect(snapshot()).toEqual(manual);
});
it("requires a choice for namesakes, a mismatched date or title, vacant coordinates, and withdrawn or duplicate episodes", () => {
  seedShow(2, 'Echo, "Again"');
  seedEpisode(17, 7, "Seven", 2);
  const file = {
    episodes: "showname,season,episode,status,name,airdate\n" + name + ",1,1,1,Seven,2010-01-01",
  };
  const [group] = previewHistory(db, file).groups;
  expect(group?.candidates.map((c) => c.showId)).toEqual([1, 2]);
  expect(group?.rows[0]?.status).toBe("unresolved");
  if (!group) throw Error("Missing group");
  expect(applyHistory(db, file, [{ key: group.key, action: "ignore" }]).totals.ignored).toBe(1);
  const choice = {
    key: group.key,
    action: "match" as const,
    showId: 1,
    season: 2,
    episodeOffset: 6,
  };
  expect(applyHistory(db, file, [{ ...choice, showId: 999 }]).totals.unresolved).toBe(1);
  expect(applyHistory(db, file, [{ ...choice, season: 3 }]).totals.unresolved).toBe(1);
  expect(applyHistory(db, file, [choice]).applied).toBe(1);
  seedEpisode(18, 7, "Seven", 2);
  expect(applyHistory(db, file, [choice]).totals.unresolved).toBe(1);
  seedEpisode(19, 9, "Nine", 2, false);
  expect(applyHistory(db, file, [{ ...choice, episodeOffset: 8 }]).totals.unresolved).toBe(1);
});
it("checks optional metadata and retains unknown series for review", () => {
  const file = {
    episodes:
      "showname,season,episode,status,name,airdate\n" +
      name +
      ",1,1,1,Wrong,\n" +
      name +
      ",1,2,1,Two,2020-06-01\nNew,1,1,1,,",
  };
  expect(applyHistory(db, file).totals.unresolved).toBe(3);
  expect(db.select().from(watchStates).all()).toEqual([]);
});
it("rejects invalid headers, malformed CSV, status, and coordinates before writing any row", () => {
  for (const row of [
    { shows: "showname,ignored,ignored\nName,0,0" },
    { episodes: "showname,status\nShow,1" },
    { episodes: "showname,season,episode,status\nShow,1,-1,1" },
    { episodes: "showname,season,episode,status\nShow,1,1,8" },
    { shows: 'showname,ignored\n"unclosed' },
    { crunchyroll: crHeader + "\nShow,1,2,,12,0" },
    { crunchyroll: crHeader + "\nShow,1,2,false,12,0" },
    { crunchyroll: crHeader + "\nShow,1,2,0,typo,100" },
    { crunchyroll: crHeader + "\nShow,1,2,perhaps,," },
  ]) {
    const before = snapshot();
    expect(() => applyHistory(db, { ...files, ...row })).toThrow();
    expect(snapshot()).toEqual(before);
  }
});
it("rolls back the whole import if a later SQLite write fails", () => {
  db.$client.exec(
    "CREATE TRIGGER reject_mark BEFORE INSERT ON watch_state BEGIN SELECT RAISE(ABORT,'fixture failure'); END;",
  );
  const before = snapshot();
  expect(() => applyHistory(db, files)).toThrow();
  expect(snapshot()).toEqual(before);
});
it("previews a selected public TMDB catalog in memory and writes the show and history atomically", () => {
  const fromCatalog = db.select().from(shows).get();
  const fromEpisode = db.select().from(episodes).get();
  if (!fromCatalog || !fromEpisode) throw Error("Fixture missing");
  const added = {
    show: { ...fromCatalog, tmdbId: 3, name: "Public series" },
    episodes: [{ ...fromEpisode, showId: 3, tmdbId: 31 }],
  };
  const file = { episodes: "showname,season,episode,status\nOwner alias,1,1,1" };
  const [group] = previewHistory(db, file).groups;
  if (!group) throw Error("Missing group");
  const choices = [
    { key: group.key, action: "match" as const, showId: 3, season: 1, episodeOffset: 0 },
  ];
  const before = snapshot();
  const preview = previewHistory(db, file, choices, [added]);
  expect(preview.catalogAdditions).toEqual([{ showId: 3, name: "Public series" }]);
  expect(preview.totals.ready).toBe(1);
  expect(snapshot()).toEqual(before);
  const bad = { ...added, episodes: [{ ...fromEpisode, showId: 3 }] };
  expect(() => applyHistory(db, file, choices, [bad])).toThrow();
  expect(snapshot()).toEqual(before);
  expect(applyHistory(db, file, choices, [added]).applied).toBe(1);
  expect(applyHistory(db, file, choices, [added]).applied).toBe(0);
  expect(db.select().from(watchStates).get()?.episodeId).toBe(31);
});
it("records an imported dropped flag without changing an existing override or future reactivation", () => {
  db.update(shows).set({ manualStatus: "paused" }).run();
  const input = { shows: files.shows };
  applyHistory(db, input);
  expect(db.select().from(shows).get()?.manualStatus).toBe("paused");
  db.update(shows).set({ manualStatus: null }).run();
  expect(applyHistory(db, input).applied).toBe(0);
  expect(db.select().from(shows).get()?.manualStatus).toBeNull();
});
it("rejects duplicate and stale decision keys and punctuated empty names never match unrelated shows", () => {
  const file = { shows: "showname,ignored\n!!!,0" };
  const [group] = previewHistory(db, file).groups;
  if (!group) throw Error("Missing group");
  const ignore = { key: group.key, action: "ignore" as const };
  expect(group.rows[0]?.status).toBe("unresolved");
  expect(() => applyHistory(db, file, [ignore, ignore])).toThrow(/duplicate/);
  expect(() => applyHistory(db, file, [{ ...ignore, key: "stale" }])).toThrow(/Unknown/);
});

const crChoice = {
  key: JSON.stringify(["crunchyroll", 'Echo, "Again"', 2]),
  action: "match" as const,
  showId: 1,
  season: 1,
  episodeOffset: 0,
};
it("requires two distinct numbered episodes before linking a Crunchyroll cour automatically", () => {
  seedEpisode(21, 1, "Later sequel", 2);
  const undated = { crunchyroll: crHeader + "\n" + name + ",2,1,true,," };
  expect(applyHistory(db, undated).totals.unresolved).toBe(1);
  const repeated = {
    crunchyroll:
      crHeader + ",airdate\n" + [1, 1].map(() => name + ",2,1,true,,,2020-06-12").join("\n"),
  };
  expect(applyHistory(db, repeated).totals.unresolved).toBe(2);
  expect(db.select().from(watchStates).all()).toEqual([]);
  expect(applyHistory(db, undated, [crChoice]).applied).toBe(1);
});
it("uses two corroborating dates within three days to select a nonzero offset over a same-number sequel", () => {
  db.$client.exec(
    "INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES (13,1,1,13,'Split part 1','2021-02-01'),(14,1,1,14,'Split part 2','2021-02-08'),(21,1,2,1,'Later sequel','2022-01-01'),(22,1,2,2,'Later sequel two','2022-01-08')",
  );
  const file = {
    crunchyroll:
      crHeader + ",airdate\n" + name + ",2,1,true,,,2021-02-04\n" + name + ",2,2,true,,,2021-02-05",
  };
  expect(applyHistory(db, file).applied).toBe(2);
  expect(
    db
      .select()
      .from(watchStates)
      .all()
      .map((e) => e.episodeId),
  ).toEqual([13, 14]);
});
it.each(["false", "0"])(
  "skips an explicit %s completion flag above the 90-percent threshold",
  (flag) => {
    const file = { crunchyroll: crHeader + "\n" + name + ",2,1," + flag + ",901.06,1000" };
    const result = applyHistory(db, file, [crChoice]);
    expect(result.totals.skipped).toBe(1);
    expect(result.applied).toBe(0);
    expect(db.select().from(watchStates).all()).toEqual([]);
  },
);
it("infers a watch at 90 percent only when the completion flag is empty", () => {
  const file = { crunchyroll: crHeader + "\n" + name + ",2,1,,89.9,100\n" + name + ",2,2,,90,100" };
  const result = applyHistory(db, file, [crChoice]);
  expect(result.totals).toMatchObject({ ready: 1, skipped: 1 });
  expect(db.select().from(watchStates).all()).toMatchObject([{ episodeId: 12 }]);
});
it("keeps missing completion and unnumbered specials in private review while applying other verified rows", () => {
  const file = {
    crunchyroll:
      crHeader +
      "\n" +
      name +
      ",2,1,true,,\n" +
      name +
      ",2,2,,,\n" +
      name +
      ",2,,true,,\n" +
      name +
      ",2,2,false,50,\n" +
      name +
      ",2,2,,5,20",
  };
  const result = applyHistory(db, file, [crChoice]);
  expect(result.total).toBe(5);
  expect(result.totals).toMatchObject({ unresolved: 2, skipped: 2, ready: 1 });
  expect(
    db
      .select()
      .from(watchStates)
      .all()
      .map((e) => e.episodeId),
  ).toEqual([11]);
  for (const row of [name + ",2,non-numeric,true,,", name + ",2,2,,typo,20"])
    expect(() => previewHistory(db, { crunchyroll: crHeader + "\n" + row })).toThrow(/Invalid/);
});
