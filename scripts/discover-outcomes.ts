// Run only on a private, checkpointed snapshot. Supply its UTC cutoff, never the reporting time.
import { existsSync, realpathSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { outcomes } from "../src/features/discover/measurement/outcomes.ts";

function report(args: string[]) {
  const [path, cutoff, option, since] = args;
  if (
    !path ||
    !cutoff ||
    (args.length !== 2 && (args.length !== 4 || option !== "--continuous-since"))
  )
    throw Error("Invalid report arguments");
  const continuousSince = since === undefined ? undefined : Date.parse(since);
  if (continuousSince !== undefined && new Date(continuousSince).toISOString() !== since)
    throw Error("Invalid resumption time");
  const file = realpathSync(path);
  const stat = statSync(file);
  const asOf = Date.parse(cutoff);
  if (
    !stat.isFile() ||
    // Another hard link can have its own WAL beside it, invisible at this path.
    stat.nlink !== 1 ||
    (stat.mode & 0o077) !== 0 ||
    ["-wal", "-shm", "-journal"].some((suffix) => existsSync(file + suffix)) ||
    new Date(asOf).toISOString() !== cutoff ||
    asOf > Math.min(Date.now(), stat.mtimeMs)
  )
    throw Error("Expected a private snapshot and its UTC cutoff");

  // immutable keeps SQLite from creating WAL sidecars, even for a WAL-mode backup.
  const db = new DatabaseSync(pathToFileURL(file).href + "?immutable=1", { readOnly: true });
  try {
    db.exec("PRAGMA query_only = ON; PRAGMA trusted_schema = OFF");
    return outcomes(db, asOf, continuousSince);
  } finally {
    db.close();
  }
}

try {
  console.log(JSON.stringify(report(process.argv.slice(2)), null, 2));
} catch {
  console.error(
    "Cannot validate the snapshot. Use node scripts/discover-outcomes.ts <private standalone SQLite backup, mode 600> <snapshot UTC time YYYY-MM-DDTHH:mm:ss.sssZ> [--continuous-since <resumption UTC time YYYY-MM-DDTHH:mm:ss.sssZ>].",
  );
  process.exitCode = 1;
}
