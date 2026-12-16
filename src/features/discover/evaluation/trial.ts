import { observedOutcomes } from "./trial-outcomes";
import { isDeepStrictEqual } from "node:util";
import { verifyAssignment } from "./trial-assignment";
import { paired } from "./trial-pairs";
import type { z } from "zod";
import { checkEdition, checkOutcome, checkViewWindow, qualified, trialInput } from "./trial-input";

type Input = z.infer<typeof trialInput>;
type Edition = Input["pairs"][number][number];
interface Title {
  first: Edition["views"][number];
  assigned: Edition["assigned"];
  fallback: boolean;
  repeats: number;
  crossover: boolean;
  outcome?: Input["outcomes"][number];
}

interface EditionPair {
  first: Title[];
  related: Set<Title>;
}

// A title has one attribution across all arms. Tied times follow frozen publication order.
function attribute(input: Input) {
  const issues = new Set<number>();
  const aliases = new Map<number, number>();
  const receipts = [];
  const pairs: EditionPair[] = [];
  let unqualified = 0;
  for (const pair of input.pairs) {
    if (pair[0].assigned === pair[1].assigned) throw Error("Unbalanced pair");
    const group: EditionPair = { first: [], related: new Set() };
    pairs.push(group);
    for (const edition of pair) {
      checkEdition(edition, input.asOf);
      if (issues.has(edition.issue)) throw Error("Duplicate edition");
      issues.add(edition.issue);
      for (const view of edition.views) {
        const known = aliases.get(view.id);
        if (known && known !== view.tmdbId) throw Error("Conflicting alias");
        aliases.set(view.id, view.tmdbId);
        if (qualified(view, edition.publishedAt, input.asOf))
          receipts.push({ view, edition, group });
        else unqualified++;
      }
    }
  }
  const titles = new Map<number, Title>();
  const seen = new Map<string, Title["first"]>();
  for (const { view, edition, group } of receipts.sort(
    (a, b) => a.view.at - b.view.at || a.edition.publishedAt - b.edition.publishedAt,
  )) {
    // Refreshes, retries and two aliases in one edition count as one view.
    const key = String(edition.issue) + "/" + String(view.tmdbId);
    const first = seen.get(key);
    if (first) {
      // Input order cannot resolve contradictory placements at the first qualified instant.
      if (first.at === view.at && (first.position !== view.position || first.lead !== view.lead))
        throw Error("Conflicting placement at first qualified view");
      continue;
    }
    seen.set(key, view);
    let title = titles.get(view.tmdbId);
    if (title) {
      title.repeats++;
      if (title.assigned !== edition.assigned) title.crossover = true;
    } else {
      title = {
        first: view,
        assigned: edition.assigned,
        fallback: edition.fallback !== null,
        repeats: 0,
        crossover: false,
      };
      titles.set(view.tmdbId, title);
      group.first.push(title);
    }
    // A repeat links two resampling units without contributing a second observation.
    group.related.add(title);
  }
  for (const outcome of input.outcomes) {
    const title = titles.get(outcome.tmdbId);
    if (!title || title.outcome) throw Error("Missing exposure or repeated outcome");
    checkOutcome(outcome, title.first.at, input.asOf);
    title.outcome = outcome;
  }
  return { pairs, titles: [...titles.values()], uniqueViews: seen.size, unqualified };
}

function summarize(titles: Title[]) {
  return {
    titles: titles.length,
    fallbacks: titles.filter((t) => t.fallback).length,
    positions: Array.from(
      { length: 6 },
      (_, i) => titles.filter((t) => t.first.position === i + 1).length,
    ),
    ...observedOutcomes(titles),
  };
}

function byAssignment(titles: Title[]) {
  const local = summarize(titles.filter((t) => t.assigned === "local"));
  const claude = summarize(titles.filter((t) => t.assigned === "claude"));
  return { local, claude };
}

function compare(pairs: EditionPair[], excludeCrossovers: boolean) {
  const include = (t: Title) => !excludeCrossovers || !t.crossover;
  const rows = pairs.map((pair) => {
    const titles = pair.first.filter(include);
    const times = titles.map((t) => t.first.at);
    return {
      ...byAssignment(titles),
      first: Math.min(...times),
      last: Math.max(...times),
      related: new Set([...pair.related].filter(include).map((t) => t.first.tmdbId)),
    };
  });
  const all = byAssignment(pairs.flatMap((p) => p.first.filter(include)));
  const matched = paired(rows);
  // A pending or one-sided pair can still contribute mature titles to either arm.
  function compareMature(metric: "starts14" | "continuation30") {
    const local = all.local[metric].rate;
    const claude = all.claude[metric].rate;
    const difference = local === null || claude === null ? null : claude - local;
    const conflicts = (estimate: number | null) =>
      difference === null || estimate === null ? null : difference * estimate < 0;
    return {
      difference,
      pairedDirectionConflict: conflicts(matched[metric].difference),
      pooledDirectionConflict: conflicts(matched[metric].pooled.difference),
    };
  }
  const starts14 = compareMature("starts14");
  return {
    ...all,
    startRateDifference: starts14.difference,
    paired: matched,
    allMature: { starts14, continuation30: compareMature("continuation30") },
  };
}

export function verifiedTrial(source: object, calendar: object, schedule: object) {
  const expected = verifyAssignment(calendar, schedule);
  const input = trialInput.parse(source);
  const actual = input.pairs.map((pair) =>
    pair.map(({ issue, publishedAt, assigned }) => ({ issue, publishedAt, assigned })),
  );
  if (!isDeepStrictEqual(actual, expected.pairs)) throw Error("Trial differs from saved schedule");
  const editions = input.pairs.flat();
  for (const [index, edition] of editions.entries()) checkViewWindow(edition, editions[index + 1]);
  return { ...score(input), assignmentVerified: true };
}

// Synthetic scoring only. This neither assigns editions nor observes production activity.
export function trial(source: object) {
  return score(trialInput.parse(source));
}

function score(input: Input) {
  const { titles, pairs, uniqueViews, unqualified } = attribute(input);
  const clean = titles.filter((t) => !t.crossover);
  return {
    version: 1,
    source: input.source,
    study: "trial",
    verdict: "inconclusive",
    apiCalls: 0,
    costUsd: 0,
    scope:
      "First qualified view per title. Claude minus local by assignment, including fallbacks. Continuation is a second regular episode within 30 days of exposure among 14-day starters.",
    pairedScope:
      "Mean Claude minus local rate across complete edition pairs, weighted equally. Missing follow-up stays pending. Exclude pairs lacking either arm’s first exposures or, for continuation, starters. Exploratory 95% intervals resample groups linked by repeated titles or overlapping observation windows. One viewer limits inference.",
    coverage: {
      pairs: input.pairs.length,
      titles: titles.length,
      uniqueViews,
      unqualified,
      repeatedTitles: titles.filter((t) => t.repeats > 0).length,
      crossovers: titles.length - clean.length,
    },
    assigned: compare(pairs, false),
    excludingCrossovers: compare(pairs, true),
  };
}
