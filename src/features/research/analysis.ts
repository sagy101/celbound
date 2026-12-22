import { activity } from "./analysis-activity.ts";
import type { ResearchEvent } from "./events.ts";
import type { ActionsEvent } from "./actions-event.ts";
import type { ExposureEvent } from "./exposure-event.ts";
import type { TrackingEvent } from "./tracking-event.ts";
import { day, individual, rhythm, seasons, surviving } from "./analysis-pace.ts";

interface Membership {
  addedAt: string;
  add?: Extract<ActionsEvent, { action: "add" }>;
  removedAt?: number;
  tracking: TrackingEvent[];
}
interface View {
  at: number;
  issue: string;
  section: ExposureEvent["section"];
  animeId: number;
  position: number;
  publishedPosition: number;
  lead: boolean;
}
interface Series {
  interval: string;
  tmdbId: number;
  priorMember: boolean | null;
  views: View[];
  members: Map<string, Membership>;
}

function collect(events: readonly ResearchEvent[], asOf: number, baseline?: readonly number[]) {
  const prior = baseline && new Set(baseline);
  const series = new Map<string, Series>();
  const ids = new Set<string>();
  for (const { id, interval, at, payload: p } of events.toSorted((a, b) => a.at - b.at)) {
    if (at > asOf || ids.has(id)) continue;
    ids.add(id);
    function get(tmdbId: number) {
      const key = interval + "/" + String(tmdbId);
      const show: Series = series.get(key) ?? {
        interval,
        tmdbId,
        priorMember: prior?.has(tmdbId) ?? null,
        views: [],
        members: new Map(),
      };
      series.set(key, show);
      return show;
    }
    if (p.kind === "exposure") {
      const view = p.observation;
      if (view.type === "action" || view.type === "dwell")
        get(view.tmdbId).views.push({
          at,
          issue: p.issue,
          section: p.section,
          animeId: view.animeId,
          position: view.position,
          publishedPosition: view.publishedPosition,
          lead: view.lead,
        });
    } else if (p.kind === "tracking" || (p.kind === "actions" && p.action !== "dismiss")) {
      const show = get(p.tmdbId);
      const member: Membership = show.members.get(p.addedAt) ?? {
        addedAt: p.addedAt,
        tracking: [],
      };
      show.members.set(p.addedAt, member);
      if (p.kind === "tracking") member.tracking.push(p);
      else if (p.action === "add") member.add = p;
      else if (p.action === "remove") member.removedAt = at;
    }
  }
  return [...series.values()];
}

function transitions(tracking: TrackingEvent[], times: number[]) {
  let stoppedAt: number | null = null;
  return tracking.flatMap((e) => {
    if (e.gesture !== "status" || e.priorStatus === e.currentStatus) return [];
    const { actionAt: at, watched, regular, aired, backlog } = e;
    const awayMs = stoppedAt === null ? null : at - stoppedAt;
    stoppedAt = e.currentStatus ? at : null;
    return [
      {
        at,
        from: e.priorStatus,
        to: e.currentStatus,
        watched,
        regular,
        aired,
        backlog,
        awayMs,
        fraction: regular ? watched / regular : null,
        earlyDrop: e.currentStatus === "dropped" && regular > 0 ? watched < regular / 2 : null,
        nextMarkAt: times.find((t) => t > at) ?? null,
      },
    ];
  });
}

function closure(
  e: Pick<TrackingEvent, "currentStatus" | "aired" | "regular" | "ended" | "backlog">,
) {
  if (!e.aired || e.backlog || e.currentStatus) return null;
  return e.ended && e.aired === e.regular ? "completed" : "caught-up";
}

function summarize(show: Series, member: Membership, repeat: boolean, asOf: number, gaps: number) {
  const { tracking, addedAt, add, removedAt } = member;
  const all = surviving(tracking);
  const marks = all.filter(individual);
  const [first, second] = all;
  const added = Date.parse(addedAt);
  const knownHistory = !show.priorMember && !repeat && add?.progress === "nothing";
  const startAt =
    !gaps &&
    knownHistory &&
    first &&
    individual(first) &&
    first.event.priorWatches === 0 &&
    first.event.actionAt >= added
      ? first.event.actionAt
      : null;
  const continuationAt =
    startAt !== null &&
    second &&
    individual(second) &&
    second.event.actionAt > startAt &&
    (second.change.seasonNumber !== first?.change.seasonNumber ||
      second.change.episodeNumber !== first.change.episodeNumber)
      ? second.event.actionAt
      : null;
  const released =
    first?.change.airDate && first.change.seasonNumber === 1 && first.change.episodeNumber === 1
      ? Date.parse(first.change.airDate)
      : null;
  const checkpoint = tracking.at(-1);
  const times = marks.map((m) => m.event.actionAt);
  const last = times.at(-1);
  return {
    interval: show.interval,
    tmdbId: show.tmdbId,
    addedAt,
    removedAt: removedAt ?? null,
    source: add?.source ?? null,
    addAnimeId: add?.animeId ?? null,
    repeat,
    priorMember: show.priorMember,
    marks: marks.length,
    startAt,
    continuationAt,
    firstObservedAt: times[0] ?? null,
    firstEpisode: first?.change.episodeNumber ?? null,
    firstSeason: first?.change.seasonNumber ?? null,
    fromAddMs: startAt === null ? null : startAt - added,
    fromReleaseDays:
      startAt !== null && released !== null && released <= startAt
        ? Math.floor((startAt - released) / day)
        : null,
    transitions: transitions(tracking, times),
    marksAt: marks.map(({ event }) => ({ at: event.actionAt, backlog: event.backlog })),
    milestones: tracking.flatMap((e, i) => {
      const prior = e.catalogBefore
        ? { ...e.catalogBefore, currentStatus: e.priorStatus }
        : tracking[i - 1];
      const from = prior ? closure(prior) : null;
      const to = closure(e);
      return from === to ? [] : [{ at: e.actionAt, gesture: e.gesture, from, to }];
    }),
    progress: checkpoint
      ? {
          at: checkpoint.actionAt,
          watched: checkpoint.watched,
          regular: checkpoint.regular,
          fraction: checkpoint.regular ? checkpoint.watched / checkpoint.regular : null,
          backlog: checkpoint.backlog,
          status: checkpoint.currentStatus,
          closed: closure(checkpoint),
          sinceMarkMs: last === undefined ? null : (removedAt ?? asOf) - last,
        }
      : null,
    seasons: seasons(tracking, marks, gaps, knownHistory),
    ...rhythm(marks),
    uncertainFirst: !!first && startAt === null,
    uncertainNext: !!second && continuationAt === null,
  };
}

function attribution(
  show: Series,
  members: ReturnType<typeof summarize>[],
  asOf: number,
  gaps: number,
) {
  const first = show.views[0];
  if (!first) return [];
  const { at } = first;
  const member = members[0];
  const tied = show.views.some(
    (v) =>
      v.at === at &&
      (v.animeId !== first.animeId || v.section !== first.section || v.issue !== first.issue),
  );
  function exclusion() {
    if (gaps) return "gaps";
    if (tied) return "ambiguous";
    if (members.length > 1 || (member && member.removedAt !== null)) return "membership-change";
    if (show.priorMember || (show.priorMember === null && !member)) return "prior-or-unknown";
    if (member && (!member.source || Date.parse(member.addedAt) <= at)) return "prior-or-unknown";
    if (member?.uncertainFirst) return "uncertain-start";
    return null;
  }
  const excluded = exclusion();
  const startAt = member?.startAt ?? null,
    next = member?.continuationAt ?? null;
  const mature14 = asOf >= at + 14 * day,
    mature30 = asOf >= at + 30 * day;
  const start14 =
    !excluded && mature14 ? startAt !== null && startAt > at && startAt <= at + 14 * day : null;
  const continuation30 =
    start14 && mature30 && !member?.uncertainNext ? next !== null && next <= at + 30 * day : null;
  return [
    {
      at,
      issue: tied ? null : first.issue,
      section: tied ? null : first.section,
      animeId: tied ? null : first.animeId,
      position: tied ? null : first.position,
      publishedPosition: tied ? null : first.publishedPosition,
      lead: tied ? null : first.lead,
      addSource: member?.source ?? null,
      addAnimeId: member?.addAnimeId ?? null,
      interval: show.interval,
      tmdbId: show.tmdbId,
      views: show.views.length,
      excluded,
      membershipObserved: !!member,
      priorMember: show.priorMember,
      mature14,
      mature30,
      start14,
      continuation30,
      // Watch marks identify the series. A matching Discover Add only links
      // the release, never a particular impression or the episode watched.
      releaseStart14:
        member?.source === "discover" && member.addAnimeId === first.animeId ? start14 : null,
      fromViewMs: start14 && startAt !== null ? startAt - at : null,
    },
  ];
}

// A series lookup never counts as a missed episode. These counts describe page
// matching only and are independent of recommendation and viewing outcomes.
function shortcutCounts(events: readonly ResearchEvent[], asOf: number) {
  function group() {
    return { destinations: new Map<string, number>(), reasons: new Map<string, number>() };
  }
  const episodes = group(),
    series = group();
  for (const { at, payload } of events) {
    if (at > asOf || payload.kind !== "shortcut") continue;
    const { destinations, reasons } = payload.episode === undefined ? series : episodes;
    const {
      destination,
      evidence: { reason },
    } = payload;
    destinations.set(destination, (destinations.get(destination) ?? 0) + 1);
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  if (!episodes.destinations.size && !series.destinations.size) return;
  function counts({ destinations, reasons }: ReturnType<typeof group>) {
    return { destinations: Object.fromEntries(destinations), reasons: Object.fromEntries(reasons) };
  }
  return { episodes: counts(episodes), series: counts(series) };
}

// Private, descriptive output only. Call with one validated interval and its
// actual observation cutoff, never the later date that an export was opened.
export function analyzeResearch(
  events: readonly ResearchEvent[],
  asOf: number,
  gaps: number,
  baseline?: readonly number[],
) {
  const shows = collect(events, asOf, baseline);
  const reports = shows.map((show) => {
    const members = [...show.members.values()].map((member, i) =>
      summarize(show, member, i > 0, asOf, gaps),
    );
    return { members, exposures: attribution(show, members, asOf, gaps) };
  });
  const members = reports.flatMap((r) => r.members);
  const { memberships, context } = activity(members, asOf);
  return {
    version: 1,
    asOf,
    gaps,
    memberships,
    context,
    shortcutDiagnostics: shortcutCounts(events, asOf),
    exposures: reports.flatMap((r) => r.exposures),
  };
}
