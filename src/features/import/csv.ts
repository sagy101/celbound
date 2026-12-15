import { completedPlay } from "../../domain/matching/reconcile.ts";
import { parse } from "csv-parse/sync";
import { z } from "zod";

export interface HistoryFiles {
  shows?: string;
  episodes?: string;
  crunchyroll?: string;
}
type FileKind = keyof HistoryFiles;
type Cell = (column: string) => string;
interface Episode {
  number: number | null;
  title: string;
  airDate: string;
  completed: boolean | null;
}
export interface HistoryGroup {
  key: string;
  source: "myepisodes" | "crunchyroll";
  showName: string;
  sourceSeason: number | null;
  entries: { row: number; episode: Episode | null; dropped: boolean }[];
}
const required = {
  shows: ["showname", "ignored"],
  episodes: ["showname", "season", "episode", "status"],
  crunchyroll: ["showname", "season", "episode", "fully_watched", "playhead", "duration"],
};
function natural(value: string, column: string, min: number) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min)
    throw new Error("Invalid " + column);
  return n;
}
function flag(value: string, column: string) {
  if (["1", "true"].includes(value.toLowerCase())) return true;
  if (["0", "false"].includes(value.toLowerCase())) return false;
  throw new Error("Invalid " + column);
}
function seconds(value: string, column: string) {
  if (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value)))
    throw new Error("Invalid " + column);
  return Number(value);
}
function completed(kind: FileKind, cell: Cell) {
  if (kind === "episodes") return flag(cell("status"), "status");
  const marked = cell("fully_watched") ? flag(cell("fully_watched"), "fully_watched") : null;
  const position = cell("playhead") ? seconds(cell("playhead"), "playhead") : null;
  const duration = cell("duration") ? seconds(cell("duration"), "duration") : null;
  if (marked === true) return true;
  if (duration === 0) throw new Error("Duration must be positive");
  return completedPlay(marked, position, duration);
}
function airDate(value: string) {
  if (!value) return "";
  const date = /^(\d{4}-\d{2}-\d{2})(?:[ T]\d{2}:\d{2}:\d{2})?$/.exec(value)?.[1];
  if (!date || !z.iso.date().safeParse(date).success) throw new Error("Invalid airdate");
  return date;
}
function readFile(kind: FileKind, text: string, groups: Map<string, HistoryGroup>) {
  const [header, ...rows] = parse(text, { bom: true, trim: true, skip_empty_lines: true });
  if (
    !header ||
    required[kind].some((h) => !header.includes(h)) ||
    new Set(header).size !== header.length
  )
    throw new Error(kind + " requires unique headers including " + required[kind].join(", "));
  const source = kind === "crunchyroll" ? kind : "myepisodes";
  for (const [i, record] of rows.entries()) {
    const cell: Cell = (column) => record[header.indexOf(column)]?.trim() ?? "";
    const row = i + 2;
    try {
      const showName = cell("showname");
      if (!showName) throw new Error("Missing showname");
      const sourceSeason =
        kind === "shows" || (kind === "crunchyroll" && !cell("season"))
          ? null
          : natural(cell("season"), "season", 0);
      const key = JSON.stringify([source, showName, sourceSeason]);
      const group: HistoryGroup = groups.get(key) ?? {
        key,
        source,
        showName,
        sourceSeason,
        entries: [],
      };
      group.entries.push({
        row,
        dropped: kind === "shows" && flag(cell("ignored"), "ignored"),
        episode:
          kind === "shows"
            ? null
            : {
                number:
                  kind === "crunchyroll" && !cell("episode")
                    ? null
                    : natural(cell("episode"), "episode", 1),
                title: cell(kind === "episodes" ? "name" : "title"),
                airDate: airDate(cell("airdate")),
                completed: completed(kind, cell),
              },
      });
      groups.set(key, group);
    } catch (error) {
      throw new Error(
        kind +
          " record " +
          String(row) +
          ": " +
          (error instanceof Error ? error.message : String(error)),
        { cause: error },
      );
    }
  }
}
export function readHistory(files: HistoryFiles) {
  const groups = new Map<string, HistoryGroup>();
  let inputs = 0;
  for (const kind of ["shows", "episodes", "crunchyroll"] as const) {
    const text = files[kind];
    if (text !== undefined) {
      readFile(kind, text, groups);
      inputs++;
    }
  }
  if (!inputs) throw new Error("Supply at least one history CSV");
  return Array.from(groups.values());
}
