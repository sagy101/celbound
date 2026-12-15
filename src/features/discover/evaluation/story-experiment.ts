import { digest } from "./snapshot";
import { pairs } from "./story-fixtures";
import { storyPatterns } from "./story-patterns";

type Pair = (typeof pairs)[number];
const metadata = { traits: [["Genre: Mystery", 100]], score: 81, connection: "none" };
const preference = { trait: "Genre: Mystery", strength: 1, trend: "unknown" };

type Patterns = ReturnType<typeof storyPatterns>;

function contrastEvidence({ left, right }: Pair, patterns: Patterns) {
  const contrastingPairs =
    typeof left === "object" && typeof right === "object" && left.pattern !== right.pattern;
  const supportedContrasts =
    contrastingPairs &&
    patterns.some(
      (p) => p.direction !== "mixed" && (p.pattern === left.pattern || p.pattern === right.pattern),
    );
  return { contrastingPairs, supportedContrasts };
}

function inspect(pair: Pair, pastPatterns: boolean, candidatePremises: boolean) {
  const { history, left, right } = pair;
  const patterns = pastPatterns ? storyPatterns(history) : [];
  const preferences = history.length ? [preference, ...patterns] : [];
  const first = candidatePremises && typeof left === "object" ? left : null;
  const second = candidatePremises && typeof right === "object" ? right : null;

  // Pattern annotations stay outside the input. Only the fictional opening is visible.
  function candidate(premise: typeof first) {
    return premise ? { ...metadata, premise: premise.text } : metadata;
  }
  const a = candidate(first);
  const b = candidate(second);
  function ballot(one: typeof a, two: typeof b) {
    return digest({
      preferences,
      candidates: [
        { slot: 1, ...one },
        { slot: 2, ...two },
      ],
    });
  }
  const original = ballot(a, b);
  // Exchanging only the text and reassigning the two slots should serialize alike
  // because every other candidate feature is identical. Neither is a new observation.
  const swapped = ballot(candidate(second), candidate(first));
  const shuffled = ballot(b, a);
  const evidence = contrastEvidence(pair, patterns);
  return {
    inputs: [original, swapped, shuffled],
    withPatterns: patterns.length > 0,
    withMixedPatterns: patterns.some((p) => p.direction === "mixed"),
    withPremises: Number(!!first) + Number(!!second),
    differentCandidates: digest(a) !== digest(b),
    contrastingPairs: candidatePremises && evidence.contrastingPairs,
    supportedContrasts: candidatePremises && evidence.supportedContrasts,
    changedByPremiseSwap: swapped !== original,
    changedBySlotShuffle: shuffled !== original,
  };
}

function cell(pastPatterns: boolean, candidatePremises: boolean) {
  const results = pairs.map((pair) => inspect(pair, pastPatterns, candidatePremises));
  return {
    pastPatterns,
    candidatePremises,
    fingerprint: digest(results.map((r) => r.inputs)),
    withPatterns: results.filter((r) => r.withPatterns).length,
    withMixedPatterns: results.filter((r) => r.withMixedPatterns).length,
    withPremises: results.reduce((total, r) => total + r.withPremises, 0),
    differentCandidates: results.filter((r) => r.differentCandidates).length,
    contrastingPairs: results.filter((r) => r.contrastingPairs).length,
    supportedContrasts: results.filter((r) => r.supportedContrasts).length,
    changedByPremiseSwap: results.filter((r) => r.changedByPremiseSwap).length,
    changedBySlotShuffle: results.filter((r) => r.changedBySlotShuffle).length,
  };
}

function removalEffects(pair: Pair) {
  const before = storyPatterns(pair.history);
  const supportedBefore = contrastEvidence(pair, before).supportedContrasts;
  const families = new Set<number>();
  for (const row of pair.history) {
    if (row.signal !== null && before.some((p) => row.patterns.includes(p.pattern)))
      families.add(row.family);
  }
  return [...families].map((family) => {
    const after = storyPatterns(pair.history.filter((row) => row.family !== family));
    const supportedAfter = contrastEvidence(pair, after).supportedContrasts;
    return {
      lostAnyPattern: before.some((p) => !after.some((q) => q.pattern === p.pattern)),
      lostAllPatterns: !after.length,
      resolvedMixedPattern: before.some(
        (p) =>
          p.direction === "mixed" &&
          after.some((q) => q.pattern === p.pattern && q.direction !== "mixed"),
      ),
      supportedBefore,
      lostContrastSupport: supportedBefore && !supportedAfter,
      gainedContrastSupport: !supportedBefore && supportedAfter,
    };
  });
}

export function familySensitivity(samples: readonly Pair[]) {
  const byPair = samples.map(removalEffects);
  const effects = byPair.flat();
  const count = (key: keyof (typeof effects)[number]) =>
    effects.filter((effect) => effect[key]).length;
  return {
    units:
      "Each removal omits one supporting family from one pair with both inputs enabled. Removals are related comparisons.",
    pairsTested: byPair.filter((rows) => rows.length).length,
    removals: effects.length,
    lostAnyPattern: count("lostAnyPattern"),
    lostAllPatterns: count("lostAllPatterns"),
    resolvedMixedPattern: count("resolvedMixedPattern"),
    supportedBefore: count("supportedBefore"),
    lostContrastSupport: count("lostContrastSupport"),
    gainedContrastSupport: count("gainedContrastSupport"),
  };
}

export function storyExperiment() {
  const setups = pairs.flatMap(({ left, right }) => [left, right]);
  return {
    version: 1,
    source: "synthetic",
    apiCalls: 0,
    costUsd: 0,
    scope:
      "Input coverage only. Hand-coded contrasts do not measure ranking or predicted enjoyment.",
    units:
      "withPremises counts candidate slots. Other cell counts are pairs. The two permutations are equivalent with matched metadata.",
    pairs: pairs.length,
    coldStarts: pairs.filter((p) => !p.history.length).length,
    sparse: pairs.filter((p) => p.history.length && !storyPatterns(p.history).length).length,
    premises: {
      available: setups.filter((s) => typeof s === "object").length,
      missing: setups.filter((s) => s === "missing").length,
      rejected: setups.filter((s) => s === "rejected").length,
    },
    familySensitivity: familySensitivity(pairs),
    cells: [cell(false, false), cell(true, false), cell(false, true), cell(true, true)],
  };
}
