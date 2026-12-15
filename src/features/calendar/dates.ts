import type { LibraryEpisode, LibraryShow } from "../show/types";

export type View = "week" | "month";
interface Period {
  start: string;
  end: string;
}
type CalendarEpisode = Pick<
  LibraryEpisode,
  "tmdbId" | "name" | "seasonNumber" | "episodeNumber" | "airDate" | "watched"
>;
export interface CalendarShow {
  tmdbId: number;
  name: string;
  status?: LibraryShow["status"];
  episodes: CalendarEpisode[];
}
interface Airing {
  show: CalendarShow;
  episode: CalendarEpisode;
}

export function dateLabel(iso: string, options: Intl.DateTimeFormatOptions) {
  return new Date(iso).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
}
function iso(date: Date) {
  return date.toISOString().slice(0, 10);
}
export function addDays(isoDay: string, amount: number) {
  const date = new Date(isoDay);
  date.setUTCDate(date.getUTCDate() + amount);
  return iso(date);
}
export function mondayOffset(day: string) {
  return (new Date(day).getUTCDay() + 6) % 7;
}
export function period(day: string, view: View): Period {
  if (view === "week") {
    const start = addDays(day, -mondayOffset(day));
    return { start, end: addDays(start, 6) };
  }
  const start = day.slice(0, 7) + "-01";
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { start, end: iso(end) };
}
export function shift(day: string, view: View, direction: number) {
  if (view === "week") return addDays(day, 7 * direction);
  const first = new Date(day);
  first.setUTCMonth(first.getUTCMonth() + direction, 1);
  const last = period(iso(first), "month").end;
  first.setUTCDate(Math.min(new Date(day).getUTCDate(), new Date(last).getUTCDate()));
  return iso(first);
}
export function calendarWindow(day: string): Period {
  return {
    start: period(shift(day, "month", -1), "month").start,
    end: period(shift(day, "month", 1), "month").end,
  };
}
// The cover lists regular episodes from tomorrow through day seven, even across Mondays.
export function nextAiring(shows: CalendarShow[], today: string) {
  const upcoming = airingsByDay(shows, { start: addDays(today, 1), end: addDays(today, 7) });
  for (const [date, entries] of upcoming) {
    if (entries.some(({ episode }) => episode.seasonNumber > 0)) return date;
  }
  return undefined;
}

export function airingsByDay(shows: CalendarShow[], { start, end }: Period) {
  const days = new Map<string, Airing[]>();
  for (const show of shows) {
    if (show.status === "dropped") continue;
    for (const episode of show.episodes) {
      const day = episode.airDate;
      if (!day || day < start || day > end) continue;
      const bucket = days.get(day);
      const item = { show, episode };
      if (bucket) bucket.push(item);
      else days.set(day, [item]);
    }
  }
  for (const bucket of days.values())
    bucket.sort(
      (a, b) =>
        a.show.name.localeCompare(b.show.name, "en") ||
        a.episode.seasonNumber - b.episode.seasonNumber ||
        a.episode.episodeNumber - b.episode.episodeNumber,
    );
  return new Map([...days].sort(([a], [b]) => a.localeCompare(b)));
}
