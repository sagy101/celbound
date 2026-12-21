import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { openDatabase } from "../../../db/client";
import { view as diagnosticView } from "./receipt";
import { kv } from "../../../db/schema";
import { registerIssue, recordView } from "./exposure";
import { changeResearch, interval, researchStatus } from "../../research/store.server";
import { researchEvent } from "../../research/events";
import { randomUUID } from "node:crypto";

type Db = ReturnType<typeof openDatabase>;
function enable(db: Db, revision = 0, archive = false, interactions = false) {
  return changeResearch({ action: "start", revision, archive, interactions, days: 90 }, db);
}
function rowsFor(db: Db, prefix: string) {
  return db
    .select()
    .from(kv)
    .all()
    .filter((r) => r.key.startsWith(prefix));
}
function events(db: Db) {
  return rowsFor(db, "research/event/").map((r) => researchEvent.parse(JSON.parse(r.value)));
}

it("requires opt-in, accepts published slots only and keeps the daily diagnostic across separate issues", () => {
  const directory = mkdtempSync(join(tmpdir(), "exposure-"));
  const db = openDatabase(directory);
  const rows = () =>
    db
      .select()
      .from(kv)
      .all()
      .filter((r) => r.key.startsWith("discover/view/"));
  const now = Date.UTC(2026, 11, 14, 8);
  const cards = [
    { tmdbId: 101, id: 11 },
    { tmdbId: 101, id: 12 },
    { tmdbId: 102, id: 13 },
  ];
  try {
    vi.stubEnv("DISCOVER_MEASUREMENT", "");
    expect(registerIssue(db, cards, "unavailable", now)).toBeNull();
    expect(db.select().from(kv).all()).toEqual([]);
    vi.stubEnv("DISCOVER_MEASUREMENT", "1");
    const start = enable(db);
    const issue = registerIssue(db, cards, "unavailable", now);
    if (!issue) throw Error("No issue");
    expect(registerIssue(db, cards, "unavailable", now + 5000)).not.toBe(issue);
    expect(rows()).toEqual([]);
    const input = { issue, id: 11, position: 1, lead: true, kind: "dwell" as const };
    expect(() => {
      recordView(db, { ...input, id: 14 }, now);
    }).toThrow(/published/);
    expect(() => {
      recordView(db, { ...input, position: 7 }, now);
    }).toThrow();
    expect(() => {
      recordView(db, { ...input, position: 2, lead: false }, now);
    }).toThrow(/position/);
    recordView(db, input, now + 6000);
    const alias = registerIssue(db, [{ id: 22, tmdbId: 101 }], "local", now + 7000);
    if (!alias) throw Error("No alias");
    recordView(db, { ...input, issue: alias, id: 22 }, now + 8000);
    recordView(db, { ...input, id: 12, kind: "action", position: 2, lead: false }, now + 9000);
    recordView(db, input, now + 11000);
    const [row] = rows();
    expect(rows()).toHaveLength(1);
    expect(JSON.parse(row?.value ?? "null")).toEqual({
      at: now + 6000,
      tmdbId: 101,
      section: "picks",
      position: 1,
      lead: true,
      issue,
      publishedPosition: 1,
      requested: "claude",
      served: "local",
      fallback: "unavailable",
      kind: "dwell",
    });
    const day = 86400000;
    expect(() => {
      recordView(db, input, now + 2 * day);
    }).toThrow(/expired/);
    expect(registerIssue(db, cards, "unavailable", now + day)).not.toBe(issue);
    registerIssue(db, cards, "local", now + 91 * day);
    expect(rows()).toEqual([]);
    expect(rowsFor(db, "discover/")).toHaveLength(1);
    changeResearch({ action: "stop", revision: start.revision }, db);
    expect(() => {
      recordView(db, input, now);
    }).toThrow(/disabled/);
  } finally {
    db.$client.close();
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true, force: true });
  }
});

it("requires explicit archive collection and a published non-lead slot even beyond six", () => {
  const directory = mkdtempSync(join(tmpdir(), "archive-views-"));
  const db = openDatabase(directory);
  const now = Date.UTC(2026, 0, 1);
  const cards = Array.from({ length: 7 }, (_, i) => ({ id: i + 1, tmdbId: i + 10 }));
  try {
    vi.stubEnv("DISCOVER_MEASUREMENT", "1");
    const first = enable(db);
    expect(registerIssue(db, cards, "archive", now)).toBeNull();
    const off = changeResearch({ action: "stop", revision: first.revision }, db);
    const second = enable(db, off.revision, true);
    const issue = registerIssue(db, cards, "archive", now);
    if (!issue) throw Error("Missing archive issue");
    const input = { issue, id: 7, position: 7, lead: false, kind: "dwell" as const };
    expect(() => {
      recordView(db, { ...input, position: 1, lead: true }, now);
    }).toThrow(/position/);
    expect(() => {
      recordView(db, { ...input, id: 6 }, now);
    }).toThrow(/position/);
    recordView(db, input, now);
    expect(events(db).map((e) => e.scope)).toEqual(["archive", "archive"]);
    registerIssue(db, cards.slice(0, 1), "local", now + 90 * 86400000);
    expect(rowsFor(db, "discover/")).toHaveLength(1);
    changeResearch({ action: "stop", revision: second.revision }, db);
    expect(() => {
      recordView(db, input, now);
    }).toThrow(/disabled/);
  } finally {
    db.$client.close();
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true, force: true });
  }
});

it.each([
  ["0", "0", false, false],
  ["0", "1", false, false],
  ["1", "0", true, false],
  ["1", "1", true, true],
] as const)(
  "ignores legacy flags %s and %s then requires explicit scopes",
  (main, extra, seasonal, archive) => {
    const directory = mkdtempSync(join(tmpdir(), "measurement-status-"));
    const db = openDatabase(directory);
    const cards = [{ id: 1, tmdbId: 2 }];
    try {
      vi.stubEnv("DISCOVER_MEASUREMENT", main);
      vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", extra);
      expect(registerIssue(db, cards, "local")).toBeNull();
      expect(registerIssue(db, cards, "archive")).toBeNull();
      expect(db.select().from(kv).all()).toEqual([]);
      vi.stubEnv("DISCOVER_MEASUREMENT", "0");
      vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "0");
      if (seasonal) enable(db, 0, archive);
      expect(Boolean(registerIssue(db, cards, "local"))).toBe(seasonal);
      expect(Boolean(registerIssue(db, cards, "archive"))).toBe(archive);
    } finally {
      db.$client.close();
      vi.unstubAllEnvs();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

it("binds actual views to the returned ranking, even when the issue has no picks", ({
  onTestFinished,
}) => {
  const directory = mkdtempSync(join(tmpdir(), "edition-"));
  const db = openDatabase(directory);
  onTestFinished(() => {
    db.$client.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const card = { id: 33, tmdbId: 44, wildcard: true, title: "Private title" };
  const first = enable(db);
  const publication = randomUUID();
  const delivery = {
    expected: interval("seasonal", db),
    publication,
    sequels: [card],
    upcoming: [{ ...card, id: 34 }],
  };
  const now = Date.now();
  const issue = registerIssue(db, [], "local", now, delivery);
  if (!issue) throw Error("Missing edition");
  const published = events(db);
  expect(published).toHaveLength(2);
  expect(published.map((e) => e.payload)).toContainEqual({
    kind: "exposure",
    issue: publication,
    section: "sequels",
    observation: { type: "published", cards: [{ animeId: 33, tmdbId: 44, wildcard: true }] },
  });
  expect(JSON.stringify(db.select().from(kv).all())).not.toContain(card.title);
  const input = {
    issue,
    id: 33,
    section: "sequels" as const,
    kind: "action" as const,
    position: 1,
    lead: true,
  };
  expect(() => {
    recordView(db, { ...input, section: "upcoming" });
  }).toThrow(/position/);
  expect(() => {
    recordView(db, { ...input, kind: "preview" });
  }).toThrow(/disabled/);
  recordView(db, input);
  recordView(db, { ...input, kind: "dwell" });
  expect(events(db)).toHaveLength(3);
  expect(events(db).map((e) => e.payload)).toContainEqual({
    kind: "exposure",
    issue: publication,
    section: "sequels",
    observation: {
      type: "action",
      animeId: 33,
      tmdbId: 44,
      wildcard: true,
      position: 1,
      publishedPosition: 1,
      lead: true,
    },
  });
  expect(rowsFor(db, "discover/view/")).toHaveLength(0);
  const off = changeResearch({ action: "stop", revision: first.revision }, db);
  enable(db, off.revision, true, true);
  expect(registerIssue(db, [card], "local", now, delivery)).toBeNull();
  expect(registerIssue(db, [card], "archive", now, { expected: null })).toBeNull();
  expect(() => {
    recordView(db, input);
  }).toThrow(/published/);
  expect(events(db)).toHaveLength(3);
  const archive = registerIssue(db, [card], "archive");
  if (!archive) throw Error("No archive");
  const play = { issue: archive, kind: "play" as const, id: 33, position: 1, lead: false };
  recordView(db, play);
  recordView(db, play);
  expect(events(db).filter((e) => e.scope === "interactions")).toHaveLength(2);
  expect(rowsFor(db, "discover/view/")).toHaveLength(0);
});

function researchDb() {
  const directory = mkdtempSync(join(tmpdir(), "roster-"));
  const db = openDatabase(directory);
  enable(db, 0, true);
  return {
    db,
    close: () => {
      db.$client.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

it("keeps a qualified event and flags a gap when its legacy diagnostic fails", ({
  onTestFinished,
}) => {
  const { db, close } = researchDb();
  onTestFinished(close);
  const issue = registerIssue(db, [{ id: 4, tmdbId: 22 }], "local");
  if (!issue) throw Error("Missing issue");
  db.$client.exec(
    "CREATE TRIGGER broken BEFORE INSERT ON kv WHEN new.key GLOB 'discover/follow/*' BEGIN SELECT RAISE(ABORT, 'fault'); END",
  );
  recordView(db, { issue, id: 4, kind: "action", position: 1, lead: true });
  expect(events(db)).toHaveLength(2);
  expect(rowsFor(db, "discover/view/")).toHaveLength(0);
  expect(researchStatus(db).gaps).toBe(1);
  db.$client.exec("DROP TRIGGER broken");
  recordView(db, { issue, id: 4, kind: "action", position: 1, lead: true });
  expect(events(db)).toHaveLength(2);
  expect(rowsFor(db, "discover/view/")).toHaveLength(1);
});

it("withholds view tokens after a failed publication", ({ onTestFinished }) => {
  const { db, close } = researchDb();
  onTestFinished(close);
  db.$client.exec(
    "CREATE TRIGGER broken BEFORE INSERT ON kv WHEN new.key GLOB 'research/event/*' BEGIN SELECT RAISE(ABORT, 'fault'); END",
  );
  expect(registerIssue(db, [{ id: 4, tmdbId: 22 }], "archive")).toBeNull();
  expect(researchStatus(db).gaps).toBe(1);
  expect(rowsFor(db, "discover/issue/")).toHaveLength(0);
});

it("records printed archive order and reveal once, independently of views and interactions", ({
  onTestFinished,
}) => {
  const { db, close } = researchDb();
  onTestFinished(close);
  const cards = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, tmdbId: i + 10 }));
  const issue = registerIssue(db, cards, "archive");
  if (!issue) throw Error("Missing issue");
  const first = {
    issue,
    section: "archive" as const,
    kind: "surfaced" as const,
    ids: [2, 3, 4, 5, 6, 7],
    limit: 6,
    lead: false,
    filtered: false,
  };
  recordView(db, first);
  recordView(db, first);
  for (const invalid of [
    { ids: [2, 2] },
    { ids: [4, 3] },
    { ids: [20] },
    { limit: 1 },
    { lead: true },
    { filtered: true },
    { section: "upcoming" as const },
  ]) {
    expect(() => {
      recordView(db, { ...first, ...invalid });
    }).toThrow();
  }
  const more = { ...first, kind: "revealed" as const, ids: [...first.ids, 8], limit: 12 };
  recordView(db, more);
  recordView(db, more);
  const printed = events(db);
  expect(printed.map((e) => e.scope)).toEqual(["archive", "archive", "archive"]);
  const revealed = printed.find(
    ({ payload }) => payload.kind === "exposure" && payload.observation.type === "revealed",
  )?.payload;
  if (revealed?.kind !== "exposure" || revealed.observation.type !== "revealed")
    throw Error("Missing reveal");
  expect(revealed.observation.cards.at(-1)).toEqual({
    animeId: 8,
    tmdbId: 17,
    publishedPosition: 8,
    wildcard: false,
  });
  expect(rowsFor(db, "discover/view/")).toHaveLength(0);
  recordView(db, { issue, id: 8, position: 7, lead: false, kind: "dwell" });
  expect(events(db)).toHaveLength(4);
  expect(rowsFor(db, "discover/view/")).toHaveLength(1);
});

it("requires current interaction consent for trailer outcomes and keeps them out of view counts", ({
  onTestFinished,
}) => {
  const { db, close } = researchDb();
  onTestFinished(close);
  const publish = () => {
    const issue = registerIssue(db, [{ id: 11, tmdbId: 33 }], "archive");
    if (!issue) throw Error("Missing issue");
    return { issue, id: 11, lead: false, position: 1 };
  };
  const disabled = publish();
  expect(() => {
    recordView(db, { ...disabled, kind: "trailer-frame" });
  }).toThrow(/disabled/);
  const restart = () => {
    const off = changeResearch({ action: "stop", revision: researchStatus(db).revision }, db);
    enable(db, off.revision, true, true);
  };
  restart();
  const card = publish();
  const kinds = [
    "play",
    "trailer-frame",
    "trailer-replay",
    "trailer-timeout",
    "trailer-external",
  ] as const;
  for (const kind of kinds) recordView(db, { ...card, kind });
  const observed = events(db).flatMap(({ scope, payload }) =>
    scope === "interactions" && payload.kind === "exposure" && payload.section === "archive"
      ? [payload.observation.type]
      : [],
  );
  expect(observed).toEqual(kinds);
  expect(rowsFor(db, "discover/view/")).toHaveLength(0);
  restart();
  expect(() => {
    recordView(db, { ...card, kind: "trailer-frame" });
  }).toThrow(/published/);
});

const expanded = Array.from({ length: 18 }, (_, i) => ({
  id: i + 1,
  tmdbId: 100 + i,
  themes: i % 2 === 0 ? [] : ["Isekai" as const],
}));

it("separates themed spreads and lower-page views from the older first-six diagnostic", ({
  onTestFinished,
}) => {
  const { db, close } = researchDb();
  onTestFinished(close);
  const issue = registerIssue(db, expanded, "claude");
  if (!issue) throw Error("Missing issue");
  expect(() => registerIssue(db, [...expanded, { id: 19, tmdbId: 119 }], "local")).toThrow();
  const spread = { theme: "Isekai" as const, page: 2 };
  const roster = {
    issue,
    spread,
    section: "picks" as const,
    kind: "revised" as const,
    ids: [14, 16, 18],
    limit: null,
    filtered: true,
    lead: true,
  };
  recordView(db, roster);
  recordView(db, roster);
  const view = { issue, id: 16, kind: "dwell" as const, position: 2, lead: false, spread };
  recordView(db, view);
  recordView(db, { ...view, kind: "action" });
  recordView(db, { ...view, id: 18, position: 6, spread: { theme: "For You", page: 3 } });
  recordView(db, { ...view, id: 7, position: 1, spread: { theme: "For You", page: 1 } });
  recordView(db, { ...view, id: 2, position: 1, spread: { theme: "Isekai", page: 1 } });
  const records = events(db).flatMap(({ payload }) =>
    payload.kind === "exposure" ? [payload.observation] : [],
  );
  expect(records).toHaveLength(6);
  expect(records).toContainEqual(
    expect.objectContaining({
      type: "revised",
      spread,
      filtered: true,
      cards: [14, 16, 18].map((id) => ({
        animeId: id,
        publishedPosition: id,
        tmdbId: 99 + id,
        wildcard: false,
      })),
    }),
  );
  expect(records).toContainEqual(
    expect.objectContaining({
      type: "dwell",
      spread,
      animeId: 16,
      position: 2,
      publishedPosition: 16,
    }),
  );
  expect(rowsFor(db, "discover/view/")).toHaveLength(0);
  recordView(db, { issue, id: 3, kind: "action", position: 3, lead: false });
  expect(rowsFor(db, "discover/view/")).toHaveLength(1);
  expect(researchStatus(db).gaps).toBe(0);
});

it("validates theme membership, page offset, local rank and section before recording", ({
  onTestFinished,
}) => {
  const { db, close } = researchDb();
  onTestFinished(close);
  const issue = registerIssue(db, expanded, "local");
  const archive = registerIssue(db, expanded, "archive");
  if (!issue || !archive) throw Error("Missing issue");
  const spread = { theme: "Isekai" as const, page: 2 };
  const view = { issue, id: 14, kind: "action" as const, position: 1, lead: false, spread };
  for (const invalid of [
    { id: 15 },
    { position: 2 },
    { spread: { ...spread, page: 3 } },
    { issue: archive },
    { id: 18, position: 7, spread: { theme: "For You" as const, page: 1 } },
  ])
    expect(() => {
      recordView(db, { ...view, ...invalid });
    }).toThrow();
  for (const ids of [[], [12], [16, 17], [14, 14], [14, 12], [1, 2, 3, 4, 5, 6, 7]]) {
    expect(() => {
      recordView(db, {
        issue,
        ids,
        spread: ids.length ? spread : { ...spread, page: 1 },
        section: "picks",
        kind: "surfaced",
        limit: null,
        filtered: true,
        lead: false,
      });
    }).toThrow();
  }
  expect(events(db)).toHaveLength(2);
});

it("credits only retained Claude cards to the model and carries local fills into research", ({
  onTestFinished,
}) => {
  const { db, close } = researchDb();
  onTestFinished(close);
  const cards = expanded.map((c) =>
    c.id === 2 || c.id === 18 ? { ...c, localFill: true as const } : c,
  );
  const issue = registerIssue(db, cards, "claude");
  if (!issue) throw Error("Missing issue");
  for (const id of [1, 2, 3, 18]) {
    const position = id === 18 ? 6 : id;
    recordView(db, {
      id,
      issue,
      position,
      lead: position === 1,
      kind: "action",
      spread: { theme: "For You", page: id === 18 ? 3 : 1 },
    });
  }
  const diagnostics = rowsFor(db, "discover/view/").map((row) =>
    diagnosticView.parse(JSON.parse(row.value)),
  );
  expect(diagnostics).toHaveLength(3);
  for (const [tmdbId, policy] of [
    [100, "claude"],
    [101, "local"],
    [102, "claude"],
  ] as const)
    expect(diagnostics).toContainEqual(
      expect.objectContaining({ tmdbId, requested: policy, served: policy, fallback: null }),
    );
  const fills = events(db).flatMap(({ payload }) =>
    payload.kind === "exposure" &&
    payload.observation.type === "action" &&
    payload.observation.localFill
      ? [payload.observation.animeId]
      : [],
  );
  expect(fills.toSorted((a, b) => a - b)).toEqual([2, 18]);
});

it("preserves original page boundaries after fully hidden spreads compact the page count", ({
  onTestFinished,
}) => {
  const { db, close } = researchDb();
  onTestFinished(close);
  const issue = registerIssue(db, expanded, "local");
  if (!issue) throw Error("Missing issue");
  const input = {
    issue,
    section: "picks" as const,
    kind: "revised" as const,
    lead: true,
    limit: null,
    filtered: false,
    spread: { theme: "For You" as const, page: 2 },
  };
  recordView(db, { ...input, ids: [13, 16, 18] });
  recordView(db, { issue, kind: "dwell", id: 16, position: 2, lead: false, spread: input.spread });
  expect(() => {
    recordView(db, { ...input, ids: [11, 14] });
  }).toThrow();
  expect(() => {
    recordView(db, {
      issue,
      kind: "action",
      id: 13,
      position: 4,
      lead: false,
      spread: input.spread,
    });
  }).toThrow();
  expect(events(db)).toHaveLength(3);
});

it("accepts Ecchi impressions only for published members of that bookmark", ({
  onTestFinished,
}) => {
  const { db, close } = researchDb();
  onTestFinished(close);
  const issue = registerIssue(
    db,
    [
      { id: 1, tmdbId: 101, themes: ["Comedy"] },
      { id: 2, tmdbId: 102, themes: ["Ecchi"] },
    ],
    "local",
  );
  if (!issue) throw Error("Missing issue");
  const spread = { theme: "Ecchi" as const, page: 1 };
  const view = { issue, position: 1, lead: true, spread, kind: "dwell" as const };
  expect(() => {
    recordView(db, { ...view, id: 1 });
  }).toThrow(/published/);
  recordView(db, { ...view, id: 2 });
  const dwells = events(db).flatMap(({ payload }) =>
    payload.kind === "exposure" && payload.observation.type === "dwell"
      ? [payload.observation]
      : [],
  );
  expect(dwells).toMatchObject([{ spread, animeId: 2, publishedPosition: 2 }]);
});
