import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import Database from "better-sqlite3";
import { z } from "zod";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { openDatabase } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import { readHistory, type HistoryFiles } from "../src/features/import/csv.ts";
import {
  applyHistory,
  indexResolutions,
  previewHistory,
  resolutionList,
} from "../src/features/import/history.ts";
import { downloadShow, searchTV } from "../src/integrations/tmdb/client.ts";

const options = {
  shows: { type: "string" },
  episodes: { type: "string" },
  crunchyroll: { type: "string" },
  resolutions: { type: "string" },
  "data-dir": { type: "string" },
  "dry-run": { type: "boolean" },
  apply: { type: "boolean" },
  search: { type: "string" },
  help: { type: "boolean" },
} as const;
const usage = `pnpm import:history [--dry-run | --apply] --data-dir DIR
  [--shows shows.csv] [--episodes episodes.csv] [--crunchyroll history.csv]
  [--resolutions decisions.json]
pnpm import:history --search "TV series title"
Preview is the default. DATA_DIR may supply --data-dir. See docs/IMPORT.md.`;
function readOnlyDatabase(directory: string) {
  const path = join(directory, "tracktv.sqlite");
  const present = existsSync(path);
  const sqlite = present
    ? new Database(path, { readonly: true, fileMustExist: true })
    : new Database(":memory:");
  const db = drizzle(sqlite, { schema });
  try {
    if (!present)
      migrate(db, { migrationsFolder: join(import.meta.dirname, "../src/db/migrations") });
    return db;
  } catch (error) {
    sqlite.close();
    throw error;
  }
}
// The CLI prints error messages. Keep paths, JSON excerpts and unknown field names private.
function readResolutions(path: string) {
  try {
    return resolutionList.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    let message: string;
    if (error instanceof SyntaxError) message = "Invalid JSON in the resolutions file.";
    else if (error instanceof z.ZodError) {
      const index = error.issues[0]?.path[0];
      message =
        typeof index === "number"
          ? `Invalid decision ${String(index + 1)}. Check its fields.`
          : "Expected an array of decisions in the resolutions file.";
    } else if (error instanceof Error && "syscall" in error)
      message = "Cannot read the resolutions file. Check the path and permissions.";
    else throw error;
    throw new Error(message, { cause: error });
  }
}
async function main() {
  const { values } = parseArgs({ options });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (values.search !== undefined) {
    if (Object.keys(values).length !== 1 || !values.search.trim())
      throw new Error("Use --search with a title on its own");
    const { results } = await searchTV(values.search.trim());
    console.log(
      JSON.stringify(
        results.map((r) => ({ showId: r.id, name: r.name, firstAirDate: r.first_air_date })),
        null,
        2,
      ),
    );
    return;
  }
  if (values.apply && values["dry-run"]) throw new Error("Choose --apply or --dry-run");
  const directory = values["data-dir"] ?? process.env.DATA_DIR;
  if (!directory?.trim()) throw new Error("Supply --data-dir DIR or set DATA_DIR");
  const files: HistoryFiles = {};
  for (const kind of ["shows", "episodes", "crunchyroll"] as const) {
    const path = values[kind];
    if (path !== undefined) files[kind] = readFileSync(path, "utf8");
  }
  const groups = readHistory(files);
  const resolutions = values.resolutions === undefined ? [] : readResolutions(values.resolutions);
  indexResolutions(groups, resolutions);
  const db = readOnlyDatabase(directory);
  const additions: Awaited<ReturnType<typeof downloadShow>>[] = [];
  try {
    const existing = new Set(
      db
        .select({ id: schema.shows.tmdbId })
        .from(schema.shows)
        .all()
        .map((s) => s.id),
    );
    for (const choice of resolutions) {
      if (choice.action === "match" && !existing.has(choice.showId)) {
        additions.push(await downloadShow(choice.showId));
        existing.add(choice.showId);
      }
    }
    if (!values.apply) {
      const report = previewHistory(db, files, resolutions, additions);
      console.log(JSON.stringify(report, null, 2));
      if (report.totals.unresolved) process.exitCode = 2;
      return;
    }
  } finally {
    db.$client.close();
  }
  const writable = openDatabase(directory);
  try {
    const report = applyHistory(writable, files, resolutions, additions);
    console.log(JSON.stringify(report, null, 2));
    if (report.totals.unresolved) process.exitCode = 2;
  } finally {
    writable.$client.close();
  }
}
try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
