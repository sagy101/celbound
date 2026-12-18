import type { Anime } from "../../integrations/anilist/media";
import type { TvMapping } from "../../integrations/idmap/client";
import type { watchProvenance } from "../show/watch-provenance";
import type { LibraryShow } from "../show/types";
import type { Features, Observation } from "../../domain/taste/profile";

export function watchedSeeds(library: LibraryShow[], mapping: Map<number, TvMapping>) {
  const shows = new Map(library.map((show) => [show.tmdbId, show]));
  const offsets = new Map<string, number[]>();
  for (const m of mapping.values()) {
    if (!shows.has(m.tmdbId)) continue;
    for (const { season, offset } of m.disputedStarts ?? [m]) {
      const slot = String(m.tmdbId) + "/" + String(season);
      const starts = offsets.get(slot) ?? [];
      starts.push(offset ?? 0);
      offsets.set(slot, starts);
    }
  }
  return [...mapping].flatMap(([id, m]) => {
    const show = shows.get(m.tmdbId);
    if (!show || !m.season) return [];
    const start = m.offset ?? 0,
      slot = String(m.tmdbId) + "/" + String(m.season);
    const end = Math.min(Infinity, ...(offsets.get(slot) ?? []).filter((n) => n > start));
    const reached = show.episodes.some(
      (e) =>
        e.watched &&
        e.seasonNumber === m.season &&
        e.episodeNumber > start &&
        e.episodeNumber <= end,
    );
    return reached ? [id] : [];
  });
}
function binged(times: number[]) {
  const sorted = times.toSorted((a, b) => a - b);
  return sorted.some((t, i) => {
    const end = sorted[i + 3];
    return end !== undefined && end - t <= 3 * 86400000;
  });
}
export function observations(
  library: LibraryShow[],
  seeds: Anime[],
  map: Map<number, TvMapping>,
  { singles, drops, votes }: ReturnType<typeof watchProvenance>,
) {
  const context: Features = {};
  const events: Observation[] = [];
  for (const show of library) {
    const regular = show.episodes.filter((e) => e.seasonNumber > 0),
      watched = regular.filter((e) => e.watched);
    const traits: Features = {};
    for (const genre of show.genres) traits["Genre: " + genre] = 1;
    for (const anime of seeds.filter((s) => map.get(s.id)?.tmdbId === show.tmdbId))
      Object.assign(traits, anime.features);
    const vote = votes.get(show.tmdbId);
    // A deliberate vote can outweigh completion, binge and Add combined. Keep it
    // separate so clearing a vote restores exactly the existing watch evidence.
    if (show.status === "completed" && vote?.choice) {
      events.push({
        key: "library:vote:" + String(show.tmdbId),
        features: traits,
        at: vote.revision,
        weight: vote.choice === "up" ? 7 : -7,
      });
    }
    const times = watched.flatMap((e) =>
      e.source === "manual" && e.changedAt && singles.has(e.changedAt)
        ? [Date.parse(e.changedAt)]
        : [],
    );
    const dropped = show.status === "dropped";
    const drop = drops.get(show.tmdbId);
    // Imports, bulk changes and legacy rows have no reliable event time. Rebuild their
    // weaker context on each read, outside the time-decaying profile.
    if (dropped ? !drop : !times.length) {
      const strength = dropped ? -0.5 : show.status === "completed" ? 1 : watched.length ? 0.25 : 0;
      for (const [name, value] of Object.entries(traits))
        context[name] = (context[name] ?? 0) + strength * value;
      continue;
    }
    // A viewer can finish a show started before transfer. Only the last positive
    // manual action may establish a finish, never a catch-up or a status edit.
    const lastSingle = Math.max(...times);
    const manualFinish =
      show.status === "completed" &&
      !watched.some(
        (e) =>
          (e.source === "manual" || e.source === "measured" || e.source === "estimated") &&
          e.changedAt &&
          Date.parse(e.changedAt) > lastSingle,
      );
    const positive = (manualFinish ? 4 : 1) + Number(binged(times));
    events.push({
      key: "library:" + String(show.tmdbId),
      at: dropped && drop ? Date.parse(drop) : lastSingle,
      features: traits,
      weight: dropped ? (watched.length < regular.length / 2 ? -3 : -1) : positive,
    });
  }
  return { events, context };
}
