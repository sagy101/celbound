import { isDeepStrictEqual } from "node:util";
import type { Features, Profile } from "../../domain/taste/profile";
import type { Anime } from "../../integrations/anilist/media";
import type { TvMapping } from "../../integrations/idmap/client";
import { listLibrary } from "../show/library";
import { finishVotes } from "../show/finish-votes";
import type { LibraryShow, FinishVote } from "../show/types";
import { creditFan, fanGroups } from "./fan-credits";
import { watchedSeeds } from "./library-taste";
import { sourceLabels, labelCredit } from "./source-labels";
import { currentProfile } from "./state";
import type { DiscoverCard } from "./types";
import { watchVersion } from "./watch-cutoff";

interface Cutoff {
  version: string;
  library: LibraryShow[];
  votes: ReadonlyMap<number, FinishVote>;
  seeds: Anime[];
  weights: Features;
  profile: Profile;
  mapping: Map<number, TvMapping>;
}

// Only compare the genres already printed on the card. A zero can also be
// a withdrawn signal or opposing feedback, so require an absent weight.
function wildcardGenres(card: DiscoverCard, weights: Features): DiscoverCard {
  const genres = card.genres.slice(0, 2).filter((genre) => genre.trim());
  const familiar = genres.find((genre) => (weights["Genre: " + genre] ?? 0) > 0);
  const different = genres.find((genre) => !Object.hasOwn(weights, "Genre: " + genre));
  if (!familiar || !different || familiar.trim().toLowerCase() === different.trim().toLowerCase())
    return card;
  return { ...card, contrast: { familiar, different } };
}

export function publicationCredits(snapshot: Cutoff, latest: Map<number, TvMapping>) {
  const changed = snapshot.version !== watchVersion();
  const library = changed ? listLibrary() : snapshot.library;
  const known = new Map(library.map((s) => [s.tmdbId, s]));
  const labels = sourceLabels(library);
  // Keep the frozen ranking. Recheck only the original edges when the
  // reader edits the Library or the public crosswalk changes mid-request.
  const refresh = changed || latest !== snapshot.mapping;
  const votes = changed ? finishVotes() : snapshot.votes;
  const reached = refresh && new Set(watchedSeeds(library, latest));
  const groups =
    reached &&
    fanGroups(
      known,
      latest,
      snapshot.seeds.filter(
        ({ id }) => reached.has(id) && latest.get(id)?.tmdbId === snapshot.mapping.get(id)?.tmdbId,
      ),
    );
  const publishPick = (card: DiscoverCard) => {
    if (card.wildcard) {
      if (latest !== snapshot.mapping) return card;
      const pick = wildcardGenres(card, snapshot.weights);
      if (!changed || !pick.contrast) return pick;
      // Ranking cache writes also advance watchVersion. Only reuse the
      // explanation if both the library context and saved profile still match.
      return isDeepStrictEqual(library, snapshot.library) &&
        isDeepStrictEqual(votes, snapshot.votes) &&
        isDeepStrictEqual(currentProfile([], snapshot.profile.at), snapshot.profile)
        ? pick
        : card;
    }
    const pick = groups ? creditFan(card, groups.get(card.id), votes) : card;
    return labelCredit(pick, labels);
  };
  return { known, labels, publishPick };
}
