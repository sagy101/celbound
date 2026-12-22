import { eq } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { shows, episodes } from "../../db/schema";
import { matchEpisode } from "../../integrations/shortcuts/match";
import { normalizeEpisodeName } from "../../integrations/shortcuts/episode-name";
import { getPreferences } from "../settings/preferences.server";
import type { Shortcut, ShortcutTarget, Resolution } from "../../lib/shortcut";
import type { ShortcutObservation } from "../../lib/shortcut-observation";
import { startShortcutObservation, recordShortcutObservation } from "../research/shortcuts.server";
import { searchLink } from "../../lib/shortcut-url";

export function enrichTarget(target: ShortcutTarget, db = getDatabase()): ShortcutTarget {
  if (!target.showId) return target;
  const show = db
    .select({ name: shows.name, original: shows.originalName })
    .from(shows)
    .where(eq(shows.tmdbId, target.showId))
    .get();
  if (show?.name.trim() !== target.title.trim()) return target;
  const original = show.original.trim();
  const aliases = original && original !== target.title && original.length <= 500 ? [original] : [];
  const name = target.name && normalizeEpisodeName(target.name);
  const rows = db
    .select({
      name: episodes.name,
      season: episodes.seasonNumber,
      episode: episodes.episodeNumber,
    })
    .from(episodes)
    .where(eq(episodes.showId, target.showId))
    .all();
  const singleSeason =
    target.season === 1 &&
    rows.some((r) => r.season === 1 && r.episode === target.episode) &&
    !rows.some((r) => r.season > 1);
  const repeatedName =
    !!name &&
    rows.some(
      (r) =>
        (r.season !== target.season || r.episode !== target.episode) &&
        normalizeEpisodeName(r.name) === name,
    );
  return { ...target, aliases, repeatedName, singleSeason };
}

export async function resolveShortcut(
  id: string,
  target: ShortcutTarget,
  expected: Pick<Shortcut, "origin" | "search" | "mode">,
  signal: AbortSignal,
  db = getDatabase(),
  automatic = false,
): Promise<Resolution> {
  function current() {
    const prefs = getPreferences(db);
    if (automatic && prefs.autoLookup === false) return;
    return prefs.shortcuts?.find(
      (s) =>
        s.id === id &&
        s.origin === expected.origin &&
        s.search === expected.search &&
        s.mode === expected.mode,
    );
  }
  const changed: Resolution = { kind: "changed", links: [] };
  const service = current();
  if (!service) return changed;
  const grant = target.showId ? startShortcutObservation(db) : null;
  let evidence: ShortcutObservation | undefined;
  const result = await matchEpisode(
    service,
    enrichTarget(target, db),
    AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    (summary) => {
      evidence = summary;
    },
  );
  if (signal.aborted || !current()) return changed;
  if (grant && target.showId && evidence && result?.kind !== "changed") {
    recordShortcutObservation(
      grant,
      {
        showId: target.showId,
        season: target.season,
        episode: target.episode,
        destination: result?.kind ?? "search",
        evidence,
      },
      db,
    );
  }
  return (
    result ?? { kind: "search", links: [{ href: searchLink(service, target), label: "Search" }] }
  );
}
