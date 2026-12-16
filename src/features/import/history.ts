import { eq } from "drizzle-orm";
import { z } from "zod";
import { inferSeason } from "../../domain/matching/season-link.ts";
import { kv, shows, watchStates } from "../../db/schema.ts";
import {
  addCatalog,
  coordinate,
  dropReceipt,
  readCatalog,
  type HistoryDatabase,
  type Metadata,
} from "./catalog.ts";
import { readHistory, type HistoryFiles, type HistoryGroup } from "./csv.ts";

export const resolutionList = z.array(
  z.discriminatedUnion("action", [
    z.strictObject({ key: z.string(), action: z.literal("ignore") }),
    z.strictObject({
      key: z.string(),
      action: z.literal("match"),
      showId: z.int().positive(),
      season: z.int().nonnegative(),
      episodeOffset: z.int(),
    }),
  ]),
);
type Resolution = z.infer<typeof resolutionList>[number];
type Catalog = ReturnType<typeof readCatalog>;
type Status = "ready" | "unchanged" | "skipped" | "unresolved" | "ignored";
interface Decision {
  row: number;
  status: Status;
  detail: string;
}
type GroupReport = Omit<HistoryGroup, "entries"> & {
  resolvedShowId: number | null;
  candidates: { showId: number; name: string }[];
  rows: (Decision & {
    sourceEpisode: number | null;
    sourceTitle: string | null;
    sourceAirDate: string | null;
  })[];
};
interface ImportReport {
  total: number;
  totals: Record<Status, number>;
  groups: GroupReport[];
  catalogAdditions: { showId: number; name: string }[];
  applied: number;
}
type Change =
  | { kind: "watch"; episodeId: number; showId: number; source: "import" | "crunchyroll" }
  | { kind: "drop"; showId: number; setDropped: boolean };
function normalize(title: string) {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
function seasonLink(
  group: HistoryGroup,
  showId: number | undefined,
  resolution: Resolution | undefined,
  catalog: Catalog,
) {
  if (resolution?.action === "match")
    return { season: resolution.season, offset: resolution.episodeOffset };
  if (group.sourceSeason === null || showId === undefined) return null;
  if (group.source === "myepisodes") return { season: group.sourceSeason, offset: 0 };
  const source = group.entries.flatMap(({ episode }) =>
    episode ? [{ number: episode.number, date: episode.airDate }] : [],
  );
  const candidates = catalog.entries
    .filter((e) => e.showId === showId)
    .map((e) => ({
      id: e.tmdbId,
      season: e.seasonNumber,
      number: e.episodeNumber,
      date: e.airDate,
    }));
  return inferSeason(source, candidates);
}

function resolveRow(
  group: HistoryGroup,
  entry: HistoryGroup["entries"][number],
  show: Catalog["series"][number] | undefined,
  resolution: Resolution | undefined,
  link: ReturnType<typeof seasonLink>,
  catalog: Catalog,
  changes: Change[],
): Decision {
  const { row, episode } = entry;
  if (resolution?.action === "ignore")
    return { row, status: "ignored", detail: "Ignored by operator" };
  if (episode?.completed === null)
    return {
      row,
      status: "unresolved",
      detail: "Missing completion evidence. Review the source record",
    };
  if (episode?.completed === false)
    return { row, status: "skipped", detail: "Not marked watched in source" };
  if (episode?.number === null)
    return {
      row,
      status: "unresolved",
      detail: "Missing episode number. Review this special or recap",
    };
  if (!show) return { row, status: "unresolved", detail: "Select a verified TMDB TV series" };
  if (!episode) {
    const receipt = dropReceipt(show.tmdbId);
    if (!entry.dropped || catalog.dropped.has(receipt))
      return { row, status: "unchanged", detail: "Kept catalog show and current status" };
    changes.push({ kind: "drop", showId: show.tmdbId, setDropped: show.manualStatus === null });
    catalog.dropped.add(receipt);
    return {
      row,
      status: "ready",
      detail:
        show.manualStatus === null
          ? "Set show to Dropped"
          : "Keep current override and record imported flag",
    };
  }
  if (!link)
    return {
      row,
      status: "unresolved",
      detail: "Season numbering needs two confirming episodes or an operator mapping",
    };
  const target = catalog.positions.get(
    coordinate(show.tmdbId, link.season, episode.number + link.offset),
  );
  if (!target)
    return {
      row,
      status: "unresolved",
      detail: "Choose a season and episode offset with one active catalog match",
    };
  if (
    resolution?.action !== "match" &&
    ((episode.title && normalize(episode.title) !== normalize(target.name)) ||
      (episode.airDate &&
        target.airDate &&
        Math.abs(Date.parse(episode.airDate) - Date.parse(target.airDate)) >
          (group.source === "crunchyroll" ? 3 * 86400000 : 0)))
  )
    return {
      row,
      status: "unresolved",
      detail: "Title or air date differs. Verify the mapping or ignore this group",
    };
  if (catalog.states.has(target.tmdbId))
    return { row, status: "unchanged", detail: "Existing decision or duplicate watch" };
  catalog.states.add(target.tmdbId);
  changes.push({
    kind: "watch",
    episodeId: target.tmdbId,
    showId: show.tmdbId,
    source: group.source === "myepisodes" ? "import" : "crunchyroll",
  });
  return { row, status: "ready", detail: "Mark watched: " + target.name };
}

export function indexResolutions(groups: HistoryGroup[], choices: readonly Resolution[]) {
  const keys = new Set(groups.map((g) => g.key));
  const index = new Map<string, Resolution>();
  for (const [position, choice] of resolutionList.parse(choices).entries()) {
    if (!keys.has(choice.key) || index.has(choice.key))
      throw new Error(`Unknown or duplicate resolution key at decision ${String(position + 1)}.`);
    index.set(choice.key, choice);
  }
  return index;
}

function plan(catalog: Catalog, files: HistoryFiles, resolutions: readonly Resolution[]) {
  const groups = readHistory(files);
  const choices = indexResolutions(groups, resolutions);
  const changes: Change[] = [];
  const report: ImportReport = {
    total: 0,
    applied: 0,
    totals: { ready: 0, unchanged: 0, skipped: 0, unresolved: 0, ignored: 0 },
    groups: [],
    catalogAdditions: catalog.missing.map((m) => ({ showId: m.show.tmdbId, name: m.show.name })),
  };
  for (const group of groups) {
    const { entries, ...identity } = group;
    const choice = choices.get(group.key);
    const name = normalize(group.showName);
    const candidates = catalog.series.filter(
      (s) => name && [s.name, s.originalName].some((n) => normalize(n) === name),
    );
    const show =
      choice?.action === "match"
        ? catalog.series.find((s) => s.tmdbId === choice.showId)
        : candidates.length === 1
          ? candidates[0]
          : undefined;
    const link = seasonLink(group, show?.tmdbId, choice, catalog);
    const rows = entries.map((entry) => {
      const decision = resolveRow(group, entry, show, choice, link, catalog, changes);
      return {
        ...decision,
        sourceEpisode: entry.episode?.number ?? null,
        sourceTitle: entry.episode?.title ?? null,
        sourceAirDate: entry.episode?.airDate ?? null,
      };
    });
    report.groups.push({
      ...identity,
      resolvedShowId: show?.tmdbId ?? null,
      candidates: candidates.map((s) => ({ showId: s.tmdbId, name: s.name })),
      rows,
    });
    for (const row of rows) {
      report.totals[row.status]++;
      report.total++;
    }
  }
  return { changes, report };
}
export function previewHistory(
  db: HistoryDatabase,
  files: HistoryFiles,
  resolutions: readonly Resolution[] = [],
  additions: readonly Metadata[] = [],
) {
  return db.transaction((tx) => plan(readCatalog(tx, additions), files, resolutions).report);
}
export function applyHistory(
  db: HistoryDatabase,
  files: HistoryFiles,
  resolutions: readonly Resolution[] = [],
  additions: readonly Metadata[] = [],
) {
  return db.transaction(
    (tx) => {
      const catalog = readCatalog(tx, additions);
      const { changes, report } = plan(catalog, files, resolutions);
      const now = new Date().toISOString();
      addCatalog(tx, catalog.missing, now);
      const touched = new Set<number>();
      for (const change of changes) {
        if (change.kind === "watch") {
          tx.insert(watchStates)
            .values({
              episodeId: change.episodeId,
              watched: true,
              source: change.source,
              changedAt: now,
            })
            .run();
        } else {
          if (change.setDropped)
            tx.update(shows)
              .set({ manualStatus: "dropped" })
              .where(eq(shows.tmdbId, change.showId))
              .run();
          tx.insert(kv)
            .values({ key: dropReceipt(change.showId), value: "1" })
            .run();
        }
        if (change.kind === "watch" || change.setDropped) touched.add(change.showId);
      }
      for (const id of touched)
        tx.update(shows).set({ lastActivityAt: now }).where(eq(shows.tmdbId, id)).run();
      report.applied = changes.length;
      return report;
    },
    { behavior: "immediate" },
  );
}
