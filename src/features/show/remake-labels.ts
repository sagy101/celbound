import { z } from "zod";
import type { SearchHit } from "./types";

type Release = Pick<SearchHit, "name" | "firstAirDate">;
const premiere = z.iso.date();

function titleKey(name: string) {
  return name.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

// Reserve literal titles before qualifying a release. Build once for the full
// list so filtering the shelf cannot change the name of an action.
export function remakeLabels(shows: Release[]) {
  const titles = new Map<string, Set<string | null>>();
  const years = new Set<string>();
  const sharedYears = new Set<string>();
  for (const { name, firstAirDate } of shows) {
    const key = titleKey(name);
    const dates = titles.get(key) ?? new Set<string | null>();
    titles.set(key, dates);
    const valid =
      firstAirDate && !firstAirDate.startsWith("0000") && premiere.safeParse(firstAirDate).success;
    if (!valid) {
      dates.add(null);
      continue;
    }
    if (dates.has(firstAirDate)) continue;
    dates.add(firstAirDate);
    const short = key + " (" + firstAirDate.slice(0, 4) + ")";
    if (years.has(short)) sharedYears.add(short);
    years.add(short);
  }
  return ({ name, firstAirDate }: Release) => {
    const dates = titles.get(titleKey(name));
    if (!firstAirDate || !dates?.has(firstAirDate) || dates.size < 2) return name;
    const title = name.trimEnd();
    const short = title + " (" + firstAirDate.slice(0, 4) + ")";
    const key = titleKey(short);
    if (!titles.has(key) && !sharedYears.has(key)) return short;
    const full = title + " (" + firstAirDate + ")";
    return titles.has(titleKey(full)) ? title + " · " + firstAirDate : full;
  };
}
