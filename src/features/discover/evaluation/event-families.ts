import { basename, dirname, join } from "node:path";
import { z } from "zod";
import type { TvMapping } from "../../../integrations/idmap/client";
import { pilotDirectory, readPilotFile } from "./pilot-store";
import { digest } from "./snapshot";

const id = z.int().positive();
const assignments = z.array(z.tuple([id, id])).max(4096);
const evidence = z.strictObject({
  version: z.literal(1),
  verifiedAt: z.int().nonnegative(),
  tmdb: assignments,
  anilist: assignments,
});

export function readEventFamilies(
  path: string | undefined,
  cutoff: number,
  mapping: ReadonlyMap<number, TvMapping>,
) {
  if (!path) return undefined;
  const root = pilotDirectory(dirname(path));
  const text = readPilotFile(join(root, basename(path)), 256 * 1024);
  const data = evidence.parse(JSON.parse(text));
  if (data.verifiedAt > cutoff) throw Error("Family evidence after cutoff");

  const series = new Map(data.tmdb);
  if (series.size !== data.tmdb.length || new Map(data.anilist).size !== data.anilist.length)
    throw Error("Repeated event family assignment");

  const events = new Map<string, number>();
  for (const [show, family] of data.tmdb) {
    const seriesId = String(show);
    events.set("library:" + seriesId, family);
    events.set("library:vote:" + seriesId, family);
    events.set("discover/add/" + seriesId, family);
  }
  for (const [release, family] of data.anilist) {
    events.set("discover/dismiss/" + String(release), family);
    // A crosswalk can disprove a binding, but cannot supply a missing assignment.
    const show = mapping.get(release)?.tmdbId;
    if (show === undefined) continue;
    if (series.has(show) && series.get(show) !== family) throw Error("Conflicting event families");
    series.set(show, family);
  }
  return { hash: digest(data), family: (key: string) => events.get(key) };
}
