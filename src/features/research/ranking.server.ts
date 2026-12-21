import { createHash } from "node:crypto";
import { affinity, type Features } from "../../domain/taste/profile";
import type { calendarSeasons } from "../../integrations/anilist/client";
import type { Anime } from "../../integrations/anilist/media";
import { rankingBody } from "../../integrations/anthropic/client";
import type { TvMapping } from "../../integrations/idmap/client";
import { getAppVersion } from "../../lib/version";
import type { EditionEvidence, makeEdition } from "../discover/edition";
import type { RankingTrace } from "../discover/season-selection";
import type { DiscoverCard } from "../discover/types";
import { rankingEvent, type RankingEvent } from "./ranking-event";

export interface Publication extends EditionEvidence {
  issue: string;
  season: ReturnType<typeof calendarSeasons>[0];
  cutoff: number;
  publishedAt: number;
  catalog: Anime[];
  current: Anime[];
  mapping: ReadonlyMap<number, TvMapping>;
  publicMapping: ReadonlyMap<number, TvMapping>;
  library: Set<number>;
  weights: Features;
  context: Features;
  stale: number[];
  trace: RankingTrace;
  draft: Awaited<ReturnType<typeof makeEdition>>;
  result: {
    ranking: RankingEvent["served"];
    picks: DiscoverCard[];
    sequels: DiscoverCard[];
    upcoming: DiscoverCard[];
  };
}

function digest(data: object) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

// Match the pilot identity. A repeated visit, alias or cached order is not a new ballot.
function editionKey({ trace, mapping }: Publication) {
  if (!trace.request) return null;
  const { slots, input } = trace.request;
  const titles = slots.map((id) => {
    const link = mapping.get(id);
    if (!link) throw Error("Missing ballot mapping");
    return link.tmdbId;
  });
  return digest({ input, titles });
}

function attempt({ attempt, request, response }: RankingTrace): RankingEvent["attempt"] {
  if (!attempt || !request) return null;
  const { system, model, output_config } = rankingBody(request.input);
  const retained = typeof response === "object" && response !== null && !Array.isArray(response);
  return {
    ...attempt,
    prompt: digest([system]),
    model,
    effort: rankingEvent.shape.attempt.unwrap().shape.effort.parse(output_config.effort),
    order: retained ? response.retained : Array.isArray(response) ? response : null,
    retained,
  };
}

function pick({ id, tmdbId, wildcard }: DiscoverCard) {
  return { animeId: id, tmdbId, wildcard };
}

// Only the numeric overlap survives. Never persist a provider dictionary, names or model text.
function traitIndex() {
  const indices = new Map<string, number>();
  const pair = ([name, value]: [string, number]): [number, number] => {
    const index = indices.get(name) ?? indices.size + 1;
    indices.set(name, index);
    return [index, value];
  };
  return { pair, encode: (values: Features) => Object.entries(values).map(pair) };
}

function exclusions(p: Publication) {
  const current = new Set(p.current.map((a) => a.id));
  const pool = new Set(p.pool.map((a) => a.id));
  return (id: number, link?: TvMapping): RankingEvent["catalog"][number]["excluded"] => {
    if (!current.has(id)) return "changed";
    if (!link) return "unmapped";
    if (p.dismissed.has(id)) return "dismissed";
    if (p.reserved.has(link.tmdbId)) return "sequel";
    if (p.library.has(link.tmdbId)) return "tracked";
    return pool.has(id) ? null : "duplicate";
  };
}

export function rankingEvidence(p: Publication): RankingEvent {
  const { pair, encode } = traitIndex();
  const excluded = exclusions(p);
  const build = getAppVersion();
  return {
    kind: "ranking",
    issue: p.issue,
    edition: editionKey(p),
    cutoff: p.cutoff,
    publishedAt: p.publishedAt,
    year: p.season.year,
    quarter: p.season.name,
    build: /^(?:[0-9a-f]{7,40}|v?\d+\.\d+\.\d+(?:-[\w.-]+)?)$/.test(build) ? build : null,
    policy: p.pool.some((c) => c.rankingMal) ? 3 : 2,
    weights: encode(p.weights),
    context: encode(p.context),
    preferences: p.trace.request?.input.preferences.map(pair) ?? [],
    catalog: p.catalog.map(({ id, features }) => {
      const link = p.mapping.get(id);
      return {
        animeId: id,
        tmdbId: link?.tmdbId ?? null,
        season: link?.season ?? null,
        offset: link?.offset ?? null,
        mapping: !link
          ? "missing"
          : !p.publicMapping.has(id)
            ? "local"
            : link.disputedStarts
              ? "disputed"
              : "mapped",
        excluded: excluded(id, link),
        connection: p.connections.get(id) ?? "none",
        traits: encode(features),
        affinity: affinity(p.weights, features),
      };
    }),
    pool: p.pool.map((c) => c.id),
    stale: p.stale,
    local: p.trace.local ?? [],
    slots: p.trace.request?.slots ?? [],
    generated: p.draft.picks.map((c) => c.id),
    ranking: p.draft.ranking,
    served: p.result.ranking,
    picks: p.result.picks.map(pick),
    sequels: p.result.sequels.map(pick),
    upcoming: p.result.upcoming.map(pick),
    attempt: attempt(p.trace),
  };
}
