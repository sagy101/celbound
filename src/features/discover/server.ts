import { randomUUID } from "node:crypto";
import { recordDismissal } from "../research/actions.server";
import { rankingEvidence } from "../research/ranking.server";
import { prepareReplay } from "../research/replay.server";
import { recordSeasonal } from "../research/providers.server";
import { interval, record } from "../research/store.server";
import { withContext } from "../../domain/taste/profile";
import { getDatabase } from "../../db/client";
import { publicationCredits } from "./publication-credits";
import { matchSeries } from "../../domain/matching/series";
import { calendarSeasons } from "../../integrations/anilist/client";
import { latestVerifiedIdMap, loadIdMap, type TvMapping } from "../../integrations/idmap/client";
import { watchCutoff, watchVersion } from "./watch-cutoff";
import { publishedRanking, type RankingTrace } from "./season-selection";
import { publicCatalog } from "./catalog";
import { saveAirtimes } from "./airtimes";
import { watchProvenance } from "../show/watch-provenance";
import { addWithReceipt } from "../show/server";
import { coordinates, hiddenPicks, matchesCoordinates, sameRelease } from "./release";
import { makeEdition, type EditionEvidence } from "./edition";
import { labelCredit } from "./source-labels";
import { observations } from "./library-taste";
import {
  dismissedIds,
  dismissPick as dismiss,
  expireCards,
  pruneArchiveTargets,
  rememberCard,
  saveProfile,
  recordPickAdded,
  overlappingCards,
  publicationId,
} from "./state";
import type { DiscoverCard, DiscoverData } from "./types";

export async function dismissPick(animeId: number, tmdbId: number) {
  const expected = interval("library");
  // SQLite pointers survive a restart. Warm a missing map before the synchronous write.
  if (!latestVerifiedIdMap()) await loadIdMap();
  dismiss(animeId, tmdbId, expected, recordDismissal);
}

export async function addDiscoverPick(tmdbId: number, animeId: number) {
  return addWithReceipt(
    tmdbId,
    undefined,
    () => {
      // Add verifies anime before downloading metadata. A newer map can arrive during that wait.
      const mapping = latestVerifiedIdMap();
      if (
        mapping?.get(animeId)?.tmdbId !== tmdbId ||
        hiddenPicks(mapping, dismissedIds()).has(animeId)
      )
        throw new Error("This pick has changed. Reload Discover and try again.");
      recordPickAdded(tmdbId, animeId);
    },
    animeId,
  );
}

export async function getDiscover(): Promise<DiscoverData> {
  const expected = interval("seasonal");
  const providers = interval("providers");
  const previous = publicationId();
  const seasons = calendarSeasons(new Date());
  const [season, nextSeason] = seasons;
  const [initial, premieres, upcoming] = await publicCatalog(seasons);
  const seasonal = [...premieres, ...upcoming];
  const atCutoff = watchCutoff(seasonal);
  const snapshot = await atCutoff(({ library, seeds, related, mapping }) => {
    const provenance = watchProvenance();
    const { events, context } = observations(library, seeds, mapping, provenance);
    const profile = saveProfile(events, Date.now(), new Set(events.map((e) => e.key)));
    saveAirtimes([...seasonal, ...related, ...seeds], mapping, library);
    const weights = withContext(profile, context);
    return {
      library,
      seeds,
      related,
      mapping,
      weights,
      profile,
      context,
      votes: provenance.votes,
      version: watchVersion(),
      hidden: dismissedIds(),
    };
  });
  const publicMapping = snapshot.mapping;
  const mapping = new Map<number, TvMapping>(publicMapping);
  // Never silently redirect a listing from the original page to a corrected series.
  const unchanged = ({ id }: { id: number }) => sameRelease(initial.get(id), publicMapping.get(id));
  const current = premieres.filter(unchanged);
  const next = upcoming.filter(unchanged);
  // A local title match has no season coordinates, so it cannot supply watch
  // evidence or airtimes. Keep title matching outside the write transaction.
  const localCandidates = snapshot.library.map((s) => ({
    id: s.tmdbId,
    title: s.name,
    originalTitle: s.originalName,
    year: s.firstAirDate ? Number(s.firstAirDate.slice(0, 4)) : null,
    animation: s.genres.includes("Animation"),
  }));
  for (const anime of [...current, ...next]) {
    if (mapping.has(anime.id)) continue;
    const id = matchSeries(
      {
        title: anime.title,
        originalTitle: anime.originalTitle,
        year: anime.date.year,
        animation: true,
      },
      localCandidates,
    );
    if (id !== null) mapping.set(anime.id, { tmdbId: id, season: null });
  }
  const { seeds, related } = snapshot;
  const all = [...seasonal, ...related];
  const db = getDatabase();

  // Ranking may wait for Claude. Keep SQLite available and recheck actions taken in another tab.
  const trace: RankingTrace | undefined = expected ? {} : undefined;
  let evidence: EditionEvidence | undefined;
  const draft = await makeEdition(
    current,
    next,
    seeds,
    related,
    mapping,
    snapshot.library,
    snapshot.weights,
    snapshot.hidden,
    trace
      ? (input) => {
          evidence = input;
        }
      : undefined,
    snapshot.votes,
    season,
    trace,
    { at: snapshot.profile.at, providers: interval("providers") },
  );
  // The crosswalk can refresh during either catalog loading or ranking. Keep
  // the original map for replay, and only carry local matches for unlisted IDs.
  const latest = await loadIdMap();
  const publication = latest === publicMapping ? mapping : new Map(latest);
  if (latest !== publicMapping) {
    for (const { id } of all) {
      const local = mapping.get(id);
      if (local && !publicMapping.has(id) && !latest.has(id)) publication.set(id, local);
    }
  }
  const observed =
    trace && evidence
      ? {
          ...evidence,
          issue: randomUUID(),
          season,
          cutoff: snapshot.profile.at,
          catalog: premieres,
          current,
          mapping,
          publicMapping,
          library: new Set(snapshot.library.map((s) => s.tmdbId)),
          weights: snapshot.weights,
          context: snapshot.context,
          trace,
          draft,
        }
      : undefined;
  const replay =
    observed?.trace.request &&
    providers &&
    providers === expected &&
    interval("providers") === providers
      ? prepareReplay(observed, snapshot.profile)
      : undefined;
  return db.transaction(
    () => {
      const hidden = hiddenPicks(publication, dismissedIds());
      const { known, labels, publishPick } = publicationCredits(snapshot, latest);
      const eligible = (
        id: number,
        tv: number,
        parentId?: number,
        expected = coordinates(mapping.get(id)),
      ) =>
        publication.get(id)?.tmdbId === tv &&
        matchesCoordinates(expected, publication.get(id)) &&
        !hidden.has(id) &&
        (parentId === undefined
          ? !known.has(tv)
          : known.has(parentId) &&
            known.get(parentId)?.manualStatus !== "dropped" &&
            known.get(tv)?.manualStatus !== "dropped");
      const fresh = (card: DiscoverCard) => eligible(card.id, card.tmdbId);
      const picks = draft.picks.filter(fresh).map(publishPick);
      const categoryPicks = draft.categoryPicks?.filter(fresh).map(publishPick) ?? [];
      const edition = {
        ranking: publishedRanking(
          draft,
          picks.map((pick) => pick.id),
        ),
        sequels: draft.sequels
          .filter(({ card, parentId }) => eligible(card.id, card.tmdbId, parentId))
          .map(({ card }) => ({ ...labelCredit(card, labels), inLibrary: known.has(card.tmdbId) })),
        picks,
        ...(categoryPicks.length && { categoryPicks }),
        upcoming: draft.upcoming.filter(fresh),
      };
      const published = new Set(
        [...edition.picks, ...categoryPicks, ...edition.sequels, ...edition.upcoming].map(
          (c) => c.id,
        ),
      );
      const overlap = overlappingCards(previous);
      expireCards();
      pruneArchiveTargets(latest);
      const parents = new Map(draft.sequels.map(({ card, parentId }) => [card.id, parentId]));
      for (const anime of all) {
        const link = mapping.get(anime.id);
        if (link && published.has(anime.id))
          rememberCard(
            anime.id,
            link.tmdbId,
            anime.features,
            parents.get(anime.id),
            !latest.has(anime.id),
            coordinates(link),
          );
      }
      // Another reader can have a different shortlist or newer seasonal listings.
      // Keep only verified, actionable releases for the duration of this overlap.
      // Its publication may already have used a corrected season while this
      // request waited for ranking. Legacy pointers still require the draft match.
      for (const { id, tmdbId, features, parentId, coordinates: original } of overlap) {
        if (published.has(id) || !tmdbId) continue;
        if (eligible(id, tmdbId, parentId, original))
          rememberCard(
            id,
            tmdbId,
            features,
            parentId,
            !latest.has(id),
            coordinates(publication.get(id)),
          );
      }
      const label = (s: typeof season) =>
        s.name.charAt(0) + s.name.slice(1).toLowerCase() + " " + String(s.year);
      const result = { ...edition, season: label(season), nextSeason: label(nextSeason) };
      if (!observed) return result;
      const { issue } = observed;
      const publicationInput = {
        ...observed,
        publishedAt: Date.now(),
        stale: observed.pool.flatMap(({ id }) => {
          const link = mapping.get(id);
          return link && !eligible(id, link.tmdbId) ? [id] : [];
        }),
        result,
      };
      const saved = record("seasonal", () => rankingEvidence(publicationInput), expected);
      if (
        saved &&
        providers === expected &&
        recordSeasonal(issue, premieres, snapshot.profile.at, providers) &&
        replay
      )
        record("providers", () => replay(publicationInput), providers);
      return saved ? { ...result, researchPublication: issue } : result;
    },
    { behavior: "immediate" },
  );
}
