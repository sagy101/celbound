import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { contributionSummary } from "./contribution-summary";
import type { Payload, ResearchEvent } from "./events";

const since = Date.UTC(2026, 0, 1);
const interval = randomUUID();
const day = 86_400_000;
const at = (d: number) => since + d * day;
const date = (d: number) => new Date(at(d)).toISOString();

function event(d: number, payload: Payload): ResearchEvent {
  return {
    version: 1,
    id: randomUUID(),
    interval,
    at: at(d),
    scope: payload.kind === "exposure" ? "seasonal" : "library",
    payload,
  };
}

function view(tmdbId: number, d: number) {
  return event(d, {
    kind: "exposure",
    issue: randomUUID(),
    section: "picks",
    observation: {
      type: "dwell",
      tmdbId,
      animeId: 11223344,
      wildcard: false,
      position: 1,
      publishedPosition: 1,
      lead: false,
    },
  });
}

function added(tmdbId: number, d: number) {
  return event(d, {
    kind: "actions",
    action: "add",
    addedAt: date(d),
    tmdbId,
    source: "discover",
    progress: "nothing",
    animeId: 11223344,
  });
}

function marked(tmdbId: number, viewed: number, episode: number) {
  const d = viewed + (episode === 1 ? 14 : 30);
  return event(d, {
    kind: "tracking",
    tmdbId,
    addedAt: date(viewed + 1),
    actionAt: at(d),
    gesture: "single",
    changes: [
      {
        episodeId: 998877 + episode,
        seasonNumber: 1,
        episodeNumber: episode,
        active: true,
        airDate: date(0).slice(0, 10),
        runtime: 24,
        before: null,
        after: { watched: true, source: "manual", revision: date(d) },
      },
    ],
    priorStatus: null,
    currentStatus: null,
    priorWatches: episode - 1,
    watched: episode,
    regular: 2,
    aired: 2,
    backlog: 2 - episode,
    latestAirDate: null,
    ended: true,
    seasons: [],
  });
}

it("exports only coarse counts per distinct series, with no totals, identifiers or dates", () => {
  const events: ResearchEvent[] = [];
  for (let id = 1; id <= 100; id++) {
    const d = id <= 10 ? 30 : id <= 35 ? 46 : 47;
    events.push(view(id, d), view(id, d + 1), added(id, d + 1), marked(id, d, 1), marked(id, d, 2));
    if (id < 10) {
      const dismiss = {
        kind: "actions",
        action: "dismiss",
        tmdbId: id,
        animeId: 11223344,
      } as const;
      events.push(event(10, dismiss), event(11, dismiss));
    }
  }
  expect(contributionSummary(events, since, [])).toStrictEqual({
    version: 1,
    period: "first 60 days",
    distinctSeries: {
      eligibleViewsUnder14Days: "50-99",
      eligibleViews14To29Days: "25-49",
      eligibleViews30DaysOrMore: "10-24",
      firstMarkWithin14Days: "25-49",
      secondMarkWithin30Days: "10-24",
      added: "100+",
      dismissed: null,
      verifiedEpisodePage: null,
      verifiedSeriesPage: null,
      searchPage: null,
    },
  });
});

it("hides small groups even if the combined population is large", () => {
  const events = Array.from({ length: 10 }, (_, i) => [
    view(i + 1, 0),
    view(i + 11, 45),
    view(i + 21, 52),
  ]).flat();
  expect(contributionSummary(events, since, [1, 11, 21])).toBeNull();
});

it("never infers playback or verification from shortcut destinations", () => {
  const events: ResearchEvent[] = [];
  for (const destination of ["series", "episode", "search"] as const) {
    for (let showId = 1; showId <= 10; showId++) {
      events.push(
        event(1, {
          kind: "shortcut",
          showId,
          destination,
          season: 7,
          episode: 77,
          evidence: {
            method: "title",
            reads: 1,
            aliasTried: false,
            episodeLink: true,
            selectorTried: false,
            seriesConfirmed: destination !== "search",
            episodeConfirmed: destination === "episode" && showId < 10,
            reason: destination === "series" ? "series" : "unverified-episode",
          },
        }),
      );
    }
  }
  expect(contributionSummary(events, since, [])?.distinctSeries).toMatchObject({
    verifiedSeriesPage: "10-24",
    verifiedEpisodePage: null,
    searchPage: "10-24",
    firstMarkWithin14Days: null,
    secondMarkWithin30Days: null,
  });
});
