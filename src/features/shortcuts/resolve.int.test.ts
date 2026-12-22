import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { openDatabase } from "../../db/client";
import { shows, episodes } from "../../db/schema";
import { setPreferences, getPreferences } from "../settings/preferences.server";
import { matchEpisode } from "../../integrations/shortcuts/match";
import { enrichTarget, resolveShortcut } from "./resolve.server";
vi.mock("../../integrations/shortcuts/match", () => ({ matchEpisode: vi.fn() }));
const service = {
  id: "e74e7979-cae0-4750-a1cd-dc323130100d",
  name: "Lily",
  origin: "https://lily.example",
  search: "https://lily.example/search?q={query}",
  mode: "episode",
} as const;
const target = { title: "Glass Lake", showId: 42, season: 2, episode: 1, name: "An Old Mirror" };
function library() {
  const dir = mkdtempSync(join(tmpdir(), "celbound-test-"));
  const db = openDatabase(dir);
  onTestFinished(() => {
    db.$client.close();
    rmSync(dir, { recursive: true, force: true });
    vi.clearAllMocks();
  });
  return db;
}

it("only adds aliases for the saved release and discounts repeated titles across seasons", () => {
  const db = library();
  const now = "2025-01-01";
  db.insert(shows)
    .values({
      tmdbId: 42,
      name: target.title,
      originalName: "ガラスの湖",
      overview: "",
      tmdbStatus: "Ended",
      genres: [],
      networks: [],
      addedAt: now,
      lastActivityAt: now,
      refreshedAt: now,
    })
    .run();
  db.insert(episodes)
    .values({ tmdbId: 123, showId: 42, seasonNumber: 2, episodeNumber: 1, name: target.name })
    .run();
  expect(enrichTarget({ ...target, showId: 43 }, db).aliases).toBeUndefined();
  expect(enrichTarget({ ...target, title: "New Glass Lake" }, db).aliases).toBeUndefined();
  expect(enrichTarget(target, db)).toMatchObject({ aliases: ["ガラスの湖"], repeatedName: false });
  db.insert(episodes)
    .values({
      tmdbId: 111,
      showId: 42,
      seasonNumber: 1,
      episodeNumber: 1,
      name: "Episode 1: AN OLD MIRROR!",
    })
    .run();
  expect(enrichTarget(target, db).repeatedName).toBe(true);
});

it("discards obsolete destinations before and after lookup if another device edits the service", async () => {
  const db = library();
  const find = () => resolveShortcut(service.id, target, service, new AbortController().signal, db);
  const changed = { kind: "changed", links: [] };
  expect(await find()).toEqual(changed);
  setPreferences({ ...getPreferences(db), shortcuts: [{ ...service, mode: "title" }] }, db);
  expect(await find()).toEqual(changed);
  expect(matchEpisode).not.toHaveBeenCalled();
  setPreferences({ ...getPreferences(db), shortcuts: [service] }, db);
  vi.mocked(matchEpisode).mockResolvedValueOnce(null);
  expect((await find()).kind).toBe("search");
  vi.mocked(matchEpisode).mockImplementationOnce(() => {
    setPreferences({ ...getPreferences(db), shortcuts: [] }, db);
    return Promise.resolve({
      kind: "series",
      links: [{ href: service.origin + "/title", label: target.title }],
    });
  });
  expect(await find()).toEqual(changed);
});

it("only corroborates the sole season when the episode belongs to the saved series", () => {
  const db = library();
  const now = "2025-01-01";
  db.insert(shows)
    .values({
      tmdbId: 42,
      name: target.title,
      originalName: target.title,
      overview: "",
      tmdbStatus: "Ended",
      genres: [],
      networks: [],
      addedAt: now,
      lastActivityAt: now,
      refreshedAt: now,
    })
    .run();
  const goal = { ...target, season: 1 };
  const row = { tmdbId: 411, showId: 42, seasonNumber: 1, episodeNumber: 1, name: target.name };
  db.insert(episodes).values(row).run();
  expect(enrichTarget(goal, db).singleSeason).toBe(true);
  expect(enrichTarget({ ...goal, episode: 2 }, db).singleSeason).toBe(false);
  db.insert(episodes)
    .values({ ...row, tmdbId: 412, seasonNumber: 2 })
    .run();
  expect(enrichTarget(goal, db).singleSeason).toBe(false);
});

it("honors manual-only settings on the server even if a device still starts automatic checks", async () => {
  const db = library();
  setPreferences({ ...getPreferences(db), shortcuts: [service], autoLookup: false }, db);
  vi.mocked(matchEpisode).mockResolvedValue(null);
  const find = (automatic: boolean) =>
    resolveShortcut(service.id, target, service, new AbortController().signal, db, automatic);
  expect((await find(true)).kind).toBe("changed");
  expect(matchEpisode).not.toHaveBeenCalled();
  expect((await find(false)).kind).toBe("search");
  expect(matchEpisode).toHaveBeenCalledOnce();
});

it("keeps a private record of the attempted episode and reason only for current, consented matches", async () => {
  const db = library();
  setPreferences({ ...getPreferences(db), shortcuts: [service] }, db);
  const find = () => resolveShortcut(service.id, target, service, new AbortController().signal, db);
  const { changeResearch } = await import("../research/store.server");
  const status = changeResearch(
    { action: "start", revision: 0, days: 90, archive: false, interactions: true },
    db,
  );
  const evidence = {
    method: "episode",
    reads: 2,
    aliasTried: false,
    episodeLink: false,
    selectorTried: false,
    seriesConfirmed: true,
    episodeConfirmed: false,
    reason: "missing-episode",
  } as const;
  let withdraw = false;
  vi.mocked(matchEpisode).mockImplementation((_service, _target, _signal, observe) => {
    observe?.(evidence);
    if (withdraw) setPreferences({ ...getPreferences(db), shortcuts: [] }, db);
    return Promise.resolve({
      kind: "series",
      links: [{ href: service.origin + "/title", label: target.title }],
    });
  });
  const records = () =>
    db.$client
      .prepare<[], { value: string }>(
        "SELECT value FROM kv WHERE key GLOB 'research/event/*' AND json_extract(value, '$.payload.kind')='shortcut'",
      )
      .all();
  await find();
  expect(records()).toHaveLength(0);
  changeResearch({ action: "shortcuts", revision: status.revision, shortcutDiagnostics: true }, db);
  expect((await find()).kind).toBe("series");
  withdraw = true;
  expect((await find()).kind).toBe("changed");
  const saved = records();
  expect(saved).toHaveLength(1);
  const row = saved[0];
  if (!row) throw Error("Missing shortcut observation");
  expect(JSON.parse(row.value)).toMatchObject({
    payload: {
      kind: "shortcut",
      showId: 42,
      season: 2,
      episode: 1,
      destination: "series",
      evidence,
    },
  });
  for (const text of [target.name, target.title, service.name, service.id, service.origin])
    expect(row.value).not.toContain(text);
});
