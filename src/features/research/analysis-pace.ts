import type { TrackingEvent } from "./tracking-event.ts";

export const day = 86_400_000;
type Change = TrackingEvent["changes"][number];
interface Entry {
  event: TrackingEvent;
  change: Change;
}

// A surviving Undo names the original revision. Never time a watch from Undo
// or a revision clock that advanced to break a tie between writes.
export function surviving(events: TrackingEvent[]) {
  const history = new Map<string, Entry>();
  const current = new Map<number, Entry>();
  for (const event of events) {
    for (const change of event.changes) {
      const { episodeId, after } = change;
      if (!change.active || !after?.watched || !change.seasonNumber || !change.episodeNumber) {
        current.delete(episodeId);
        continue;
      }
      const key = String(episodeId) + "/" + after.revision;
      const entry = { event, change };
      if (event.gesture !== "undo") history.set(key, entry);
      current.set(episodeId, history.get(key) ?? entry);
    }
  }
  return [...current.values()].sort((a, b) => a.event.actionAt - b.event.actionAt);
}

export function individual({ event, change }: Entry) {
  return (
    event.gesture === "single" &&
    event.changes.length === 1 &&
    !change.before?.watched &&
    change.after?.source === "manual"
  );
}

export function rhythm(marks: Entry[]) {
  const times = marks.map((m) => m.event.actionAt);
  const gaps = times
    .slice(1)
    .map((time, i) => time - (times[i] ?? time))
    .sort((a, b) => a - b);
  const lower = gaps[Math.floor((gaps.length - 1) / 2)],
    upper = gaps[Math.floor(gaps.length / 2)];
  const days = [...new Set(times.map((t) => Math.floor(t / day)))];
  let run = 0,
    longestActiveRunDays = 0;
  for (const [i, date] of days.entries()) {
    run = days[i - 1] === date - 1 ? run + 1 : 1;
    longestActiveRunDays = Math.max(longestActiveRunDays, run);
  }
  let left = 0,
    peak72h = 0;
  for (const [i, at] of times.entries()) {
    while (at - (times[left] ?? at) > 3 * day) left++;
    peak72h = Math.max(peak72h, i - left + 1);
  }
  return {
    peak72h,
    binge: peak72h >= 4,
    activeDays: days.length,
    longestActiveRunDays,
    longestGapMs: gaps.at(-1) ?? null,
    medianGapMs: lower === undefined || upper === undefined ? null : (lower + upper) / 2,
    knownRuntimes: marks.filter((m) => m.change.runtime !== null).length,
    catalogMinutes: marks.some((m) => m.change.runtime === null)
      ? null
      : marks.reduce((sum, m) => sum + (m.change.runtime ?? 0), 0),
  };
}

// A date-only release never charges the viewer for the wait until it aired.
function adjusted(marks: Entry[]) {
  let days = 0,
    releaseDayReturns = 0;
  for (const [i, { event, change }] of marks.entries()) {
    const previous = marks[i - 1]?.event.actionAt;
    const watched = Math.floor(event.actionAt / day);
    const released = change.airDate ? Date.parse(change.airDate) / day : Infinity;
    if (released > watched || change.episodeNumber !== i + 1) return null;
    if (previous !== undefined) {
      if (previous >= event.actionAt) return null;
      days += watched - Math.max(Math.floor(previous / day), released);
      if (released === watched) releaseDayReturns++;
    }
  }
  return { days, releaseDayReturns };
}

export function seasons(
  events: TrackingEvent[],
  marks: Entry[],
  gaps: number,
  knownHistory: boolean,
) {
  const latest = events.at(-1);
  if (!latest) return [];
  return latest.seasons.map((season) => {
    const { seasonNumber, regular } = season;
    const subset = marks.filter((m) => m.change.seasonNumber === seasonNumber);
    const first = subset[0]?.event,
      last = subset.at(-1)?.event;
    const initial = first?.seasons.find((s) => s.seasonNumber === seasonNumber);
    const stable = events.every(
      (e) =>
        e.seasons.find((s) => s.seasonNumber === seasonNumber)?.episodeSetHash ===
        season.episodeSetHash,
    );
    const mixed = events.some((e) =>
      e.changes.some(
        (c) =>
          c.seasonNumber === seasonNumber &&
          (!c.active ||
            !c.after?.watched ||
            c.before !== null ||
            !individual({ event: e, change: c })),
      ),
    );
    const fullyReleased =
      initial && stable && initial.knownDates === regular ? initial.aired === regular : null;
    const complete = season.watched === regular && subset.length === regular && regular > 1;
    function exclusion() {
      if (gaps) return "gaps";
      if (!knownHistory) return "prior-or-unknown";
      if (!stable) return "catalog-change";
      if (mixed) return "mixed-or-corrected";
      if (!complete) return "incomplete-or-single";
      return null;
    }
    const excluded = exclusion();
    const timing = !excluded && season.knownDates === regular ? adjusted(subset) : null;
    const elapsedMs =
      timing && fullyReleased && first && last ? last.actionAt - first.actionAt : null;
    return {
      seasonNumber,
      regular,
      watched: season.watched,
      fullyReleased,
      elapsedMs,
      daysPerTransition: elapsedMs === null ? null : elapsedMs / day / (regular - 1),
      adjustedDays: timing?.days ?? null,
      releaseDayReturns: timing?.releaseDayReturns ?? null,
      excluded: excluded ?? (timing ? null : "dates-or-order"),
      ...rhythm(subset),
      finaleLagDays:
        timing && last && season.latestAirDate
          ? Math.floor(last.actionAt / day) - Date.parse(season.latestAirDate) / day
          : null,
    };
  });
}
