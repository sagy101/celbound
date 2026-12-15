import type { Candidate, RankedPick } from "../../../domain/recommend/rank";
import { affinity, updateProfile, withContext, type Features } from "../../../domain/taste/profile";
import { selectSeason } from "../season-selection";
import { digest } from "./snapshot";

const modes = ["local", "scriptedLast", "fallback"] as const;
type Mode = (typeof modes)[number];
const conflict = "Tag: Love Triangle";
const alternative = "Tag: Time Travel";
const favourites = ["Detective", "Cycling", "Cooking", "Music", "Space"];
const context = Object.fromEntries(favourites.map((tag) => ["Tag: " + tag, 4]));

function candidate(id: number, tag: string, quality: number, genre: string): Candidate {
  return {
    id,
    features: { [tag]: 1 },
    quality,
    popularity: 1000,
    genres: [genre],
    recommendedBy: null,
  };
}

// Isolate one finish vote on a different series against an initially neutral trait.
// The profile already contains any completion evidence. No watch outcome is inferred.
function profiles() {
  const at = Date.UTC(2026, 8, 1);
  const vote = (trait: string, weight: number) => ({
    key: "vote",
    features: { [trait]: 1 },
    at,
    weight,
  });
  const negative = updateProfile(undefined, [vote(conflict, -7)], at);
  return {
    before: context,
    after: withContext(negative, context),
    unrelated: withContext(updateProfile(undefined, [vote("Tag: Robots", -7)], at), context),
    cleared: withContext(updateProfile(negative, [vote(conflict, 0)], at), context),
  };
}

async function select(mode: Mode, candidates: Candidate[], weights: Features) {
  const result = await selectSeason(
    candidates,
    weights,
    mode === "local"
      ? undefined
      : (ballot) => {
          if (mode === "fallback") return Promise.resolve(null);
          // Hold the whole order fixed by identity even when the shortlist changes slots.
          const slots = [...Object.keys(context), alternative, conflict].map((tag) => {
            const item = ballot.candidates.find((candidate) => candidate.traits.includes(tag));
            if (!item) throw Error("Missing synthetic candidate");
            return item.slot;
          });
          if (new Set(slots).size !== candidates.length)
            throw Error("Invalid synthetic permutation");
          return Promise.resolve(slots);
        },
  );
  const expected = { local: "local", scriptedLast: "claude", fallback: "unavailable" };
  if (result.ranking !== expected[mode]) throw Error("Unexpected selection path");
  return result.picks;
}

function full(picks: RankedPick[]) {
  return (
    picks.length === 6 &&
    new Set(picks.map((p) => p.id)).size === 6 &&
    picks.filter((p) => p.wildcard).length === 1
  );
}

async function pair(mode: Mode, quality: number, targetId: number) {
  const otherId = targetId === 6 ? 7 : 6;
  const target = candidate(targetId, conflict, quality, "Drama");
  const pool = [
    ...favourites.map((tag, index) => candidate(index + 1, "Tag: " + tag, 88, tag)),
    target,
    candidate(otherId, alternative, 80, "Drama"),
  ];
  const weights = profiles();
  const run = (profile: Features) => select(mode, pool, profile);
  const before = await run(weights.before);
  const after = await run(weights.after);
  const unrelated = await run(weights.unrelated);
  const cleared = await run(weights.cleared);
  const shownBefore = before.some((pick) => pick.id === targetId);
  const selected = after.find((pick) => pick.id === targetId);
  const enteredAsWildcard = !shownBefore && !!selected?.wildcard;
  return {
    affinityDecreased:
      affinity(weights.after, target.features) < affinity(weights.before, target.features),
    shownBefore,
    shownAfter: !!selected,
    wildcardAfter: !!selected?.wildcard,
    enteredAsWildcard,
    displacedAlternative:
      enteredAsWildcard &&
      before.some((pick) => pick.id === otherId) &&
      !after.some((pick) => pick.id === otherId),
    leftSix: shownBefore && !selected,
    unrelatedChanged: digest(before) !== digest(unrelated),
    clearedChanged: digest(before) !== digest(cleared),
    sixWithOneWildcard: [before, after, unrelated, cleared].every(full),
    lists: digest([before, after, unrelated, cleared]),
  };
}

export async function wildcardExperiment() {
  const cells = [];
  let fallbackDifferences = 0;
  let scriptedLastPairs = 0;
  // 80 qualifies at exactly eight points behind 88. 79 is the adjacent control.
  for (const quality of [80, 79]) {
    const local: string[] = [];
    for (const mode of modes) {
      const pairs = await Promise.all([6, 7].map((id) => pair(mode, quality, id)));
      if (mode === "local") local.push(...pairs.map((p) => p.lists));
      if (mode === "fallback")
        fallbackDifferences += pairs.filter((p, i) => p.lists !== local[i]).length;
      if (mode === "scriptedLast") scriptedLastPairs += pairs.length;
      const count = (key: Exclude<keyof (typeof pairs)[number], "lists">) =>
        pairs.filter((p) => p[key]).length;
      cells.push({
        mode,
        quality,
        pairs: pairs.length,
        affinityDecreased: count("affinityDecreased"),
        shownBefore: count("shownBefore"),
        shownAfter: count("shownAfter"),
        wildcardAfter: count("wildcardAfter"),
        enteredAsWildcard: count("enteredAsWildcard"),
        displacedAlternative: count("displacedAlternative"),
        leftSix: count("leftSix"),
        unrelatedChanged: count("unrelatedChanged"),
        clearedChanged: count("clearedChanged"),
        sixWithOneWildcard: count("sixWithOneWildcard"),
      });
    }
  }
  return {
    version: 1,
    source: "synthetic",
    apiCalls: 0,
    costUsd: 0,
    scope:
      "Five matches rated 88 and a neutral alternative rated 80 compete with the candidate at the listed quality. A negative finish vote on a different series affects only that candidate. Scripted rankings always place it last. No model or viewer outcomes.",
    units:
      "Each cell counts two related before-and-after comparisons with the candidate IDs exchanged to check ties.",
    fallbackDifferences,
    scriptedLastPairs,
    cells,
  };
}
