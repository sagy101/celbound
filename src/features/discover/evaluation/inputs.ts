import { ratingCoverage } from "./rating-coverage";
import { familyCoverage, tasteEvidence, tastePreferences } from "./taste-evidence";
import type { RankingInput } from "../../../integrations/anthropic/client";
import { selectSeason, traits, preference } from "../season-selection";
import { requestFor, type Arm } from "./budget";
import { candidateEvidence } from "./candidate-evidence";
import { digest, prepare, type Frozen, type Snapshot } from "./snapshot";

type Trait = [string, number];

// Reserve room for up to four conflicts, keeping the same field, trait and slot limits.
function signedTraits(sorted: Trait[], limit: number) {
  const reserved = sorted.filter(([, weight]) => weight < 0).slice(0, 4);
  const selected = new Set([...reserved, ...sorted]);
  const keep = new Set([...selected].slice(0, limit));
  return sorted.filter((item) => keep.has(item));
}

function coverage({ preferences, candidates }: RankingInput) {
  const negative = new Set(preferences.filter(([, v]) => v < 0).map(([name]) => name));
  const available = new Set(candidates.flatMap((c) => c.traits));
  return {
    eligible: preferences.length > 0,
    preferences: preferences.length,
    negative: negative.size,
    matched: preferences.filter(([name]) => available.has(name)).length,
    conflicts: candidates.filter((c) => c.traits.some((name) => negative.has(name))).length,
    slots: candidates.length,
  };
}
// Use the same compression, slot order and field limits as the deployed request.
// Only the selected preferences and the visibility of matches differ between arms.
export function inputVariants(
  current: RankingInput,
  { eligible, weights, slots }: ReturnType<typeof prepare>,
) {
  const all = slots.map((id) => {
    const candidate = eligible.find((c) => c.id === id);
    if (!candidate) throw Error("Missing slot in input experiment");
    return traits(candidate.features).map(([name]) => name);
  });
  const available = new Set(all.flat());
  const relevantWeights = traits(weights)
    .filter(([name]) => available.has(name))
    .map(preference);
  // Keep an eligible pair when a title has no matching traits, and include its cost.
  if (!relevantWeights.length)
    return { relevant: current, signed: current, aligned: current, originalRetained: true };
  const preferences = signedTraits(relevantWeights, 16);
  const aligned = current.candidates.map((candidate, index) => {
    const names = new Set(all[index]);
    const relevant = signedTraits(
      preferences.filter(([name]) => names.has(name)),
      10,
    ).map(([name]) => name);
    const selected = [...new Set([...relevant, ...candidate.traits])].slice(0, 10);
    return { ...candidate, traits: [...names].filter((name) => selected.includes(name)) };
  });

  return {
    originalRetained: false,
    relevant: { ...current, preferences: relevantWeights.slice(0, 16) },
    signed: { ...current, preferences },
    aligned: { preferences, candidates: aligned },
  };
}

function measure(
  { input, variants, metadata, taste }: Awaited<ReturnType<typeof comparisonBallots>>[number],
  snapshot: Snapshot,
) {
  const { relevant, signed, aligned, originalRetained } = variants;
  const preferences = taste();
  const candidates = metadata.connection.candidates;
  const weights = candidates.flatMap((c) => c.traits.map(([, weight]) => weight));
  return {
    originalRetained,
    current: coverage(input),
    relevant: coverage(relevant),
    signed: coverage(signed),
    aligned: coverage(aligned),
    evidence: {
      nonzeroStrength: preferences.filter((p) => p.strength !== 0).length,
      knownSupport: preferences.filter((p) => p.support !== "unknown").length,
      knownSource: preferences.filter((p) => p.evidence !== "unknown" && p.evidence !== "mixed")
        .length,
      knownTrend: preferences.filter((p) => p.trend !== "unknown").length,
      ...familyCoverage(preferences, snapshot),
      distinctWeights: new Set(weights).size,
      recommended: candidates.filter((c) => c.recommended).length,
      knownConnection: candidates.filter(
        (c) => c.connection === "finished" || c.connection === "caught-up",
      ).length,
    },
  };
}

// Each contrast is intended to isolate one category. Some paired requests
// can be identical even when requests within each arm are distinct.
const contrasts: [Arm, Arm][] = [
  ["deployed", "relevant"],
  ["relevant", "signed"],
  ["signed", "aligned"],
  ["deployed", "rubric"],
  ["rubric", "strength"],
  ["strength", "support"],
  ["support", "trend"],
  ["rubric", "relevance"],
  ["relevance", "connection"],
  ["deployed", "medium"],
  ["deployed", "long"],
  ["long", "adaptive"],
  ["adaptive", "adaptiveMedium"],
  ["sonnet", "sonnetMedium"],
  ["adaptive", "sonnet"],
  ["adaptiveMedium", "sonnetMedium"],
];

function requestCounts(ballots: Awaited<ReturnType<typeof comparisonBallots>>) {
  const fingerprints = (arm: Arm) =>
    requestsFor(ballots, arm).map(({ request }) => {
      const { messages, system, ...settings } = request;
      return {
        full: digest(request),
        ballot: digest(messages),
        system,
        settings: digest(settings),
      };
    });
  const cache: Partial<Record<Arm, ReturnType<typeof fingerprints>>> = {};
  const rows = (arm: Arm) => (cache[arm] ??= fingerprints(arm));
  const distinct = (arm: Arm) => new Set(rows(arm).map((row) => row.full)).size;
  const pairedRequests = contrasts.map(([incumbent, challenger]) => {
    const first = rows(incumbent);
    const second = rows(challenger);
    const changed = (part: keyof (typeof first)[number]) =>
      first.filter((row, index) => row[part] !== second[index]?.[part]).length;
    return {
      incumbent,
      challenger,
      changedRequests: changed("full"),
      changedBallots: changed("ballot"),
      changedPrompts: changed("system"),
      changedSettings: changed("settings"),
    };
  });
  return {
    distinctRequests: {
      deployed: distinct("deployed"),
      relevant: distinct("relevant"),
      signed: distinct("signed"),
      aligned: distinct("aligned"),
      strength: distinct("strength"),
      support: distinct("support"),
      trend: distinct("trend"),
      relevance: distinct("relevance"),
      connection: distinct("connection"),
    },
    pairedRequests,
  };
}

// Compare the actual anonymous requests. Never return the digests or the evidence itself.
export async function compareInputs(frozen: Frozen, ...additional: Frozen[]) {
  // Slot indexes and case IDs are local to their own manifest.
  const groups = await Promise.all(
    [frozen, ...additional].map(async (file) => {
      const ballots = await comparisonBallots(file);
      const byIndex = new Map(ballots.map((b) => [b.index, b]));
      const cases = file.cases.map((snapshot, index) => {
        const ballot = byIndex.get(index);
        return ballot ? measure(ballot, snapshot) : { skipped: "no eligible ballot" };
      });
      return { ballots, cases };
    }),
  );
  const ballots = groups.flatMap((group) => group.ballots);
  return {
    apiCalls: 0,
    costUsd: 0,
    ballots: ballots.length,
    ratings: ratingCoverage([frozen, ...additional].flatMap((file) => file.cases)),
    ...requestCounts(ballots),
    cases: groups.flatMap((group) => group.cases),
  };
}

// Capture and offline comparisons must reconstruct exactly the same eligible requests.
export async function comparisonBallots(frozen: Frozen) {
  const ballots: {
    index: number;
    input: RankingInput;
    variants: ReturnType<typeof inputVariants>;
    metadata: ReturnType<typeof candidateEvidence>;
    taste: () => ReturnType<typeof tasteEvidence>;
  }[] = [];
  for (const [index, s] of frozen.cases.entries()) {
    const prepared = prepare(s);
    const { eligible, weights, slots: current } = prepared;
    const slots = frozen.slots[index];
    if (!slots || digest(slots) !== digest(current)) throw Error("Shortlist drift");
    await selectSeason(eligible, weights, (input) => {
      let evidence: ReturnType<typeof tasteEvidence> | undefined;
      ballots.push({
        index,
        input,
        variants: inputVariants(input, prepared),
        metadata: candidateEvidence(input, prepared),
        taste: () => (evidence ??= tasteEvidence(input, s)),
      });
      return Promise.resolve(null);
    });
  }
  return ballots;
}
export function requestsFor(ballots: Awaited<ReturnType<typeof comparisonBallots>>, arm: Arm) {
  return ballots.map(({ index, input, variants, metadata, taste }) => {
    if (
      arm === "relevance" ||
      arm === "connection" ||
      arm === "strength" ||
      arm === "support" ||
      arm === "trend"
    ) {
      const ballot =
        arm === "relevance" || arm === "connection"
          ? metadata[arm]
          : { preferences: tastePreferences(taste(), arm), candidates: input.candidates };
      const request = requestFor(input, "rubric");
      return {
        index,
        slots: input.candidates.length,
        changed: digest(ballot) !== digest(input),
        request: { ...request, messages: [{ role: "user", content: JSON.stringify(ballot) }] },
      };
    }
    const ballot =
      arm === "relevant" || arm === "signed" || arm === "aligned" ? variants[arm] : input;
    return {
      index,
      slots: input.candidates.length,
      changed: digest(ballot) !== digest(input),
      request: requestFor(ballot, arm),
    };
  });
}
