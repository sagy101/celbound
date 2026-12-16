import { arm } from "./budget";
import { captureSummary } from "./capture-summary";
import { costReport } from "./cost-report";
import { comparisonBallots } from "./inputs";
import { pairedInterval } from "./paired-interval";
import { prepareRecording, receiptSchema, verifyRecordingPlan } from "./recording";
import { eligibleStart, metrics, pairedPointDelta, replay, summarizePairs } from "./replay";
import { digest, readFrozen, type Frozen } from "./snapshot";

interface Evidence {
  arm: string;
  receipt: object;
  recorded: object;
}

type Scored = Awaited<ReturnType<typeof replay>>["cases"][number];
interface Match {
  incumbent: Scored;
  challenger: Scored;
}

type Families = ReadonlyMap<number, number>;

function difference(input: Frozen, matches: Match[], families?: Families, local = false) {
  const deltas = new Map(
    matches.map(
      ({ challenger, incumbent }) =>
        [challenger.caseId, pairedPointDelta(challenger, local ? undefined : incumbent)] as const,
    ),
  );
  return {
    paired: summarizePairs([...deltas.values()]),
    uncertainty: pairedInterval(input, deltas, families),
  };
}

function summarize(input: Frozen, matches: Match[], families?: Families) {
  const scores = (ranks: (match: Match) => number[]) =>
    matches.length ? metrics(matches.map(ranks)) : null;
  return {
    local: scores(({ incumbent }) => [incumbent.personalized]),
    incumbent: scores(({ incumbent }) => incumbent.draws.map((d) => d.rank)),
    challenger: scores(({ challenger }) => challenger.draws.map((d) => d.rank)),
    ...difference(input, matches, families),
  };
}

// Sensitivity check only. Keep failures in the primary comparison and use
// the same repetition on both sides when isolating actual model orders.
function contrast(
  input: Frozen,
  matches: Match[],
  changed: Set<number>,
  ballots: number,
  families?: Families,
) {
  const different = matches.filter((m) => changed.has(m.incumbent.caseId));
  const used: Match[] = [];
  let matchedDraws = 0;
  for (const { incumbent, challenger } of different) {
    const keep = (i: number) => incumbent.draws[i]?.used && challenger.draws[i]?.used;
    const select = (row: Scored) => ({ ...row, draws: row.draws.filter((_, i) => keep(i)) });
    const a = select(incumbent);
    if (!a.draws.length) continue;
    matchedDraws += a.draws.length;
    used.push({ incumbent: a, challenger: select(challenger) });
  }
  return {
    changedRequests: changed.size,
    identicalRequests: ballots - changed.size,
    ...summarize(input, different, families),
    bothUsed: { matchedDraws, ...summarize(input, used, families) },
  };
}

export async function pairedReport(
  manifest: Frozen,
  observations: object,
  reference: Evidence,
  variant: Evidence,
  capture?: object,
  families?: Families,
) {
  const labels = structuredClone(observations);
  const score = await preparePairedReport(manifest, reference, variant, capture, families);
  return score(labels);
}

// Validate the entire capture before a held-out caller opens either outcome source.
export async function preparePairedReport(
  manifest: Frozen,
  reference: Evidence,
  variant: Evidence,
  capture?: object,
  families?: Families,
) {
  const familyMap = families && new Map(families);
  const [incumbent, challenger, summary] = structuredClone([reference, variant, capture] as const);
  if (incumbent.arm === challenger.arm) throw Error("Choose two distinct policies");
  const input = readFrozen(JSON.stringify(manifest));
  const ballots = await comparisonBallots(input);
  function prepare(evidence: Evidence) {
    const policy = arm.parse(evidence.arm);
    const receipt = receiptSchema.parse(evidence.receipt);
    const { draws, run } = receipt.plan;
    const expected = verifyRecordingPlan(input, ballots, receipt.plan, policy);
    const recording = prepareRecording(input, receipt, evidence.recorded);
    return {
      draws,
      run,
      ...recording,
      requests: new Map(expected.requests.map((r) => [r.caseId, r.sha256])),
      summary: { arm: policy, receipt: digest(receipt) },
    };
  }
  const a = prepare(incumbent);
  const b = prepare(challenger);
  if (a.draws !== b.draws) throw Error("Unequal draws per case");
  if (digest(a.run ?? {}) !== digest(b.run ?? {})) throw Error("Policies came from different runs");
  const verified = summary === undefined ? null : captureSummary(summary, input, ballots, a, b);
  async function score(policy: ReturnType<typeof prepare>, attached: ReturnType<typeof a.attach>) {
    const result = await replay(input, attached);
    return {
      ...policy,
      cases: result.cases,
      summary: {
        ...policy.summary,
        attempts: result.draws,
        fallbacks: result.fallbacks,
        uncredited: result.uncredited,
      },
    };
  }
  return async (observations: object) => {
    // Snapshot both attachments and their label hash before either replay yields.
    const labelsHash = digest(observations);
    const baseline = a.attach(observations);
    const alternative = b.attach(observations);
    const control = await score(a, baseline);
    const trial = await score(b, alternative);
    const changed = new Set<number>();
    for (const [id, hash] of trial.requests) if (control.requests.get(id) !== hash) changed.add(id);
    const matches: Match[] = [];
    for (const [i, c] of trial.cases.entries()) {
      const other = control.cases[i];
      if (other?.caseId !== c.caseId || c.draws.length !== other.draws.length)
        throw Error("Unmatched replay");
      if (eligibleStart(c) && c.draws.length) matches.push({ incumbent: other, challenger: c });
    }
    const all = summarize(input, matches, familyMap);
    return {
      version: 1,
      source: "paired offline replay",
      schedule: control.run?.schedule ?? null,
      verdict: "inconclusive",
      apiCalls: 0,
      costUsd: 0,
      capture: structuredClone(verified),
      ...(verified ? { costs: costReport(verified) } : {}),
      sha256: input.sha256,
      labelsHash,
      snapshots: input.cases.length,
      ballots: ballots.length,
      eligibleStarts: trial.cases.filter(eligibleStart).length,
      drawsPerBallot: trial.draws,
      local: all.local,
      incumbent: { ...control.summary, scores: all.incumbent },
      challenger: { ...trial.summary, scores: all.challenger },
      paired: all.paired,
      contrast: contrast(input, matches, changed, ballots.length, familyMap),
      ...(familyMap ? { againstLocal: difference(input, matches, familyMap, true) } : {}),
      uncertainty: all.uncertainty,
      pools: {
        small: summarize(
          input,
          matches.filter(({ incumbent }) => incumbent.eligible <= 6),
          familyMap,
        ),
        large: summarize(
          input,
          matches.filter(({ incumbent }) => incumbent.eligible > 6),
          familyMap,
        ),
      },
    };
  };
}
