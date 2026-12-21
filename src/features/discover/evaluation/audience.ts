import { adjusted, belowPriorWeight, policies, priorWeight } from "./audience-rating";
import { checkAudiencePublications, coldProfile } from "./audience-publications";
import { checkIdentities } from "./pilot-key";
import { pairedReach } from "./rating-reach";
import { support } from "./rating-coverage";
import { pairedInterval } from "./paired-interval";
import { localList, metrics, rankPoints, summarizePairs } from "./replay";
import { freeze, pair, publishable, verify, type Snapshot, type Frozen } from "./snapshot";

// Coverage and exposure always refer to the original evidence, before imputation.
function cohort(s: Snapshot, target: number | undefined) {
  const titles = publishable(s);
  const start = titles.find((c) => c.id === target);
  return {
    caseId: s.caseId,
    titles,
    noStart: target === undefined,
    start,
    cold: coldProfile(s),
    smallPool: titles.length >= 2 && titles.length <= 6,
  };
}

async function compareLists(frozen: Frozen) {
  verify(frozen);
  checkIdentities(frozen.cases);
  const titles = frozen.cases.flatMap(publishable);
  const matched = titles.filter((c) => c.mal).length;
  if (!matched) throw Error("No MAL data for publishable titles at the snapshot cutoff");
  const levels = frozen.cases.map(support);
  const evidence = { unpublishable: 0, none: 0, partial: 0, complete: 0 };
  for (const level of levels) evidence[level]++;
  const coverage = {
    evidence,
    eligible: titles.length,
    matched,
    belowPriorWeight: titles.filter(belowPriorWeight).length,
    bothRated: titles.filter((c) => c.mal && c.quality).length,
  };
  // Counterfactuals always start from the recorded AniList field.
  const control = frozen.cases.map((s) => {
    const copy = { ...s };
    delete copy.qualityPolicy;
    return copy;
  });
  const runs = await Promise.all(
    policies.map(async (policy) => {
      const data = freeze(
        control.map((s) => ({
          ...s,
          candidates: s.candidates.map((c) => ({ ...c, quality: adjusted(c, policy) })),
        })),
      );
      const lists = await Promise.all(data.cases.map((s) => localList(s)));
      return { policy, sha256: data.sha256, lists };
    }),
  );
  checkAudiencePublications(frozen.cases, runs);
  const baseline = runs.find((run) => run.policy === "anilist");
  if (baseline?.sha256 !== freeze(control).sha256) throw Error("Changed audience baseline");
  const paired = frozen.cases.flatMap((s, index) =>
    levels[index] === "complete" ? [{ index, titles: publishable(s) }] : [],
  );
  return { coverage, runs, baseline, levels, paired };
}

// Inspect sensitivity to the quality signal before any outcome window has matured.
export async function audiencePreview(frozen: Frozen) {
  const { coverage, runs, baseline, paired } = await compareLists(frozen);
  return {
    source: "composition",
    editions: frozen.cases.length,
    ...coverage,
    pairedExposure: runs.map(({ policy, lists }) => ({
      policy,
      segments: pairedReach(paired, lists, baseline.lists, priorWeight),
    })),
    policies: runs.map(({ policy, lists }) => {
      let changedFirst = 0,
        moved = 0,
        newEntries = 0,
        removed = 0;
      for (const [i, ids] of lists.entries()) {
        const previous = baseline.lists[i];
        if (!previous) throw Error("Missing baseline list");
        if (ids[0] !== previous[0]) changedFirst++;
        removed += previous.filter((id) => !ids.includes(id)).length;
        for (const [position, id] of ids.entries()) {
          if (!previous.includes(id)) newEntries++;
          else if (previous[position] !== id) moved++;
        }
      }
      return { policy, changedFirst, moved, newEntries, removed };
    }),
  };
}

function pairedSummary(
  frozen: Frozen,
  rows: (ReturnType<typeof cohort> & { rank: number; reference: number })[],
) {
  const starts = rows.filter((c) => c.start);
  const deltas = new Map(
    starts.map((c) => [c.caseId, rankPoints(c.rank) - rankPoints(c.reference)]),
  );
  const noStart = rows.filter((c) => c.noStart).length;
  return {
    noStart,
    retrievalMiss: rows.length - starts.length - noStart,
    scored: metrics(starts.map((c) => [c.rank])),
    vsAniList: summarizePairs([...deltas.values()]),
    uncertainty: pairedInterval(frozen, deltas),
  };
}

export async function audience(input: Frozen, labels: object) {
  const frozen = structuredClone(input);
  const cohorts = pair(frozen, labels).map(({ s, row }) => cohort(s, row.start?.id));
  const { coverage, runs, baseline, levels, paired } = await compareLists(frozen);
  return runs.map(({ policy, sha256, lists }) => {
    const cases = cohorts.map((group, i) => {
      const ids = lists[i];
      const reference = baseline.lists[i];
      if (!ids || !reference) throw Error("Missing audience list");
      return {
        ...group,
        shown: group.titles.filter((c) => ids.includes(c.id)),
        reference: reference.findIndex((id) => id === group.start?.id) + 1,
        rank: ids.findIndex((id) => id === group.start?.id) + 1,
      };
    });
    const dated = cases.filter((_, i) => levels[i] === "complete");
    const shown = cases.flatMap((c) => c.shown);
    const starts = cases.filter((c) => c.start);
    const summarize = (rows: typeof starts) => metrics(rows.map((c) => [c.rank]));
    return {
      policy,
      sha256,
      ...coverage,
      scored: summarize(starts),
      paired: pairedSummary(frozen, dated),
      pairedCohorts: {
        cold: pairedSummary(
          frozen,
          dated.filter((c) => c.cold),
        ),
        personalized: pairedSummary(
          frozen,
          dated.filter((c) => !c.cold),
        ),
        smallPool: pairedSummary(
          frozen,
          dated.filter((c) => c.smallPool),
        ),
        largePool: pairedSummary(
          frozen,
          dated.filter((c) => c.titles.length > 6),
        ),
      },
      pairedSegments: pairedReach(paired, lists, baseline.lists, priorWeight, cohorts),
      matchedStarts: summarize(starts.filter((c) => c.start?.mal && c.start.quality)),
      exposure: {
        shown: shown.length,
        belowPriorWeight: shown.filter(belowPriorWeight).length,
        withoutMal: shown.filter((c) => !c.mal).length,
        unrated: shown.filter((c) => !c.mal && !c.quality).length,
      },
      cohorts: {
        cold: summarize(starts.filter((c) => c.cold)),
        personalized: summarize(starts.filter((c) => !c.cold)),
        smallPool: summarize(starts.filter((c) => c.smallPool)),
      },
    };
  });
}
