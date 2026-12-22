import { rankingSignals } from "../preview/release";
import type { ScoreCutoff } from "../preview/ranking-scores";
import { hiddenPicks, release } from "./release";
import { discoverCard } from "./discover-card";
import type { Candidate, RankedPick } from "../../domain/recommend/rank";
import type { RankingTrace } from "./season-selection";
import { seasonalSupplements } from "./seasonal-supplements";
import { seasonLimit } from "./themes";
import { rankSeason } from "./model-ranking";
import type { Features } from "../../domain/taste/profile";
import type { calendarSeasons } from "../../integrations/anilist/client";
import type { Anime } from "../../integrations/anilist/media";
import type { TvMapping } from "../../integrations/idmap/client";
import { creditFan, fanGroups } from "./fan-credits";
import type { FinishVote, LibraryShow } from "../show/types";
import type { DiscoverCard } from "./types";

export { hiddenPicks };

// A reason can link only to the show that supplied it. Names alone may be ambiguous.
function source(show: LibraryShow) {
  return { tmdbId: show.tmdbId, title: show.name };
}

export interface EditionEvidence {
  pool: Candidate[];
  dismissed: Set<number>;
  connections: Map<number, "finished" | "caught-up">;
  reserved: Set<number>;
}

export async function makeEdition(
  current: Anime[],
  next: Anime[],
  seeds: Anime[],
  related: Anime[],
  mapping: Map<number, TvMapping>,
  library: LibraryShow[],
  weights: Features,
  dismissed: Set<number>,
  observe?: (evidence: EditionEvidence) => void,
  votes: ReadonlyMap<number, FinishVote> = new Map(),
  season?: ReturnType<typeof calendarSeasons>[0],
  trace?: RankingTrace,
  cutoff?: ScoreCutoff,
) {
  const known = new Map(library.map((s) => [s.tmdbId, s])),
    recommended = fanGroups(known, mapping, seeds),
    sequels = new Map<number, LibraryShow>();
  for (const seed of seeds) {
    const mapped = mapping.get(seed.id),
      show = mapped && known.get(mapped.tmdbId);
    if (!show || show.status === "dropped") continue;
    for (const id of seed.sequelIds) sequels.set(id, show);
  }
  const watchedIds = hiddenPicks(mapping, new Set(seeds.map((s) => s.id)));
  const hidden = hiddenPicks(mapping, dismissed);
  const cards = new Map<number, DiscoverCard>();
  for (const anime of [...current, ...next, ...related]) {
    const mapped = mapping.get(anime.id);
    if (!mapped || hidden.has(anime.id)) continue;
    cards.set(anime.id, discoverCard(anime, mapped, known.has(mapped.tmdbId)));
  }
  const sequelCards: { card: DiscoverCard; parentId: number }[] = [],
    reserved = new Set<number>(),
    parts = new Set<string>();
  for (const anime of [...current, ...next, ...related]) {
    const card = cards.get(anime.id),
      parent = sequels.get(anime.id),
      mapped = mapping.get(anime.id);
    if (
      card &&
      parent &&
      mapped &&
      !parts.has(release(anime.id, mapped)) &&
      !watchedIds.has(anime.id) &&
      ["NOT_YET_RELEASED", "RELEASING"].includes(anime.status ?? "")
    ) {
      sequelCards.push({
        card: { ...card, why: "Sequel to " + parent.name, source: source(parent) },
        parentId: parent.tmdbId,
      });
      parts.add(release(anime.id, mapped));
      reserved.add(card.tmdbId);
    }
  }
  const fresh = (anime: Anime) => {
    const card = cards.get(anime.id);
    if (!card || card.inLibrary || reserved.has(card.tmdbId)) return false;
    // Ordinary picks add an entire TV show. Prefer the first current listing over next season.
    reserved.add(card.tmdbId);
    return true;
  };
  const candidates = current.filter(fresh).map((a) => ({
    ...a,
    ...rankingSignals(a, mapping.get(a.id), "seasonal", cutoff),
    recommendedBy: recommended.get(a.id)?.first.name ?? null,
  }));
  // Only the operator needs the pre-ranking evidence. Keep it out of the
  // returned edition, including when the caller serializes the entire draft.
  if (observe) {
    const connections = new Map<number, "finished" | "caught-up">();
    for (const [id, { first: show }] of recommended)
      connections.set(id, show.status === "completed" ? "finished" : "caught-up");
    observe({
      pool: candidates,
      connections,
      reserved: new Set(sequelCards.map(({ card }) => card.tmdbId)),
      dismissed: hidden,
    });
  }
  const selection = await rankSeason(candidates, weights, mapping, season, trace, seasonLimit);
  const publish = (p: RankedPick) => {
    const c = cards.get(p.id);
    if (!c) return [];
    const localFill = selection.retained && !selection.retained.has(p.id);
    return [
      creditFan(
        { ...c, ...p, ...(localFill && { localFill: true as const }) },
        recommended.get(p.id),
        votes,
      ),
    ];
  };
  const picks = selection.picks.flatMap(publish);
  const categoryPicks = seasonalSupplements(candidates, weights, cards, picks).flatMap(publish);
  const upcoming = next
    .filter(fresh)
    .toSorted(
      (a, b) =>
        (a.date.year ?? 9999) - (b.date.year ?? 9999) ||
        (a.date.month ?? 13) - (b.date.month ?? 13) ||
        (a.date.day ?? 32) - (b.date.day ?? 32) ||
        b.popularity - a.popularity,
    )
    .flatMap((a) => {
      const card = cards.get(a.id);
      return card ? [card] : [];
    });
  return {
    sequels: sequelCards,
    picks,
    ...(categoryPicks.length && { categoryPicks }),
    upcoming,
    ranking: selection.ranking,
    retained: selection.retained,
  };
}
