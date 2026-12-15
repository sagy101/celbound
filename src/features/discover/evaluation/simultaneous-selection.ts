import { choosePicks } from "../../../domain/recommend/rank";
import { affinity, updateProfile, withContext } from "../../../domain/taste/profile";
import { adjusted, policies } from "./audience-rating";
import { prepare, publicationTime, type Snapshot } from "./snapshot";

// A model sees neither genre caps nor every relevance weight. Include even
// stale candidates, since they compete for places before the last filter.
export function selection(snapshot: Snapshot) {
  const { eligible, slots, weights } = prepare(snapshot);
  const titles = new Map(eligible.map((c) => [c.id, c.tmdbId]));
  const candidates = eligible.toSorted((a, b) => a.id - b.id);
  const ballot = candidates.filter((c) => slots.includes(c.id));
  const features = ballot.flatMap((c) => Object.keys(c.features));
  // Unique priorities can tie after a similarity penalty. Preserve catalog
  // order for that tie-break only where the ballot has overlapping traits.
  // A 3 / n gap cannot close under the maximum 0.9 penalty for two or three slots.
  const overlap = ballot.length >= 4 && new Set(features).size < features.length;
  const control = choosePicks(
    candidates.map((c) => ({ ...c, recommendedBy: null })),
    {},
  );
  // Compare the evidence at one instant, so a small difference between the
  // requests' start times doesn't by itself distinguish simultaneous copies.
  const common = withContext(
    updateProfile(undefined, snapshot.events, publicationTime(snapshot)),
    snapshot.context,
  );
  const fits = ballot.map((c) => ({ series: c.tmdbId, fit: affinity(weights, c.features) }));
  return {
    pool: new Map(
      candidates.map((c) => [
        c.tmdbId,
        {
          genres: new Set(c.genres),
          features: c.features,
          popularity: c.popularity,
          quality: c.quality,
          // A refresh can observe identical ratings at a different valid instant.
          dated: c.quality > 0 && c.anilistAt !== undefined,
          mean: c.mal?.mean,
          votes: c.mal?.votes,
          recommended: c.recommended,
          affinity: affinity(common, c.features),
          stale: snapshot.stale.includes(c.id),
        },
      ]),
    ),
    // A release alias can decide a tie under MAL even with an unchanged live ballot.
    // A mixed study applies all five policies even to an unrated edition.
    audience: policies.map((policy) =>
      choosePicks(
        eligible.map((c) => ({ ...c, quality: adjusted(c, policy) })),
        weights,
      )
        .filter((pick) => !snapshot.stale.includes(pick.id))
        .map((pick) => titles.get(pick.id)),
    ),
    control: control.map((c) => titles.get(c.id)),
    popularity: candidates.toSorted((a, b) => b.popularity - a.popularity).map((c) => c.tmdbId),
    ties: overlap ? ballot.map((c) => c.tmdbId) : [],
    // The wildcard uses actual cutoff fit even when the compressed ballot
    // and the order of the local shortlist are unchanged.
    reserve: new Map(
      fits.map(({ series, fit }) => [
        series,
        {
          sign: Math.sign(fit),
          rank: fits.filter((f) => Math.abs(f.fit) < Math.abs(fit)).length,
        },
      ]),
    ),
  };
}
