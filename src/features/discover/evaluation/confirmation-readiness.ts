import { z } from "zod";
import {
  cost,
  paddedCount,
  paddedInput,
  savedOptions,
  standardCapNanoUsd,
  type Arm,
} from "./budget";
import { confirmationPlan } from "./confirmation-feasibility";
import { requestsFor } from "./inputs";
import { digest } from "./snapshot";
import type { inspectSplit } from "./split";

type Split = Awaited<ReturnType<typeof inspectSplit>>;

// Uniform raw token scenarios per policy. The actual operator still counts
// every request and reserves the complete batch before generation.
function estimate(requests: ReturnType<typeof requestsFor>, raw: number) {
  const inputTokens = z.int().positive().parse(raw);
  const paddedTokens = paddedInput.parse(paddedCount(inputTokens));
  const request = requests[0]?.request;
  if (!request) return null;
  const { model, max_tokens: outputLimit } = request;
  if (requests.some(({ request: r }) => r.model !== model || r.max_tokens !== outputLimit))
    throw Error("Expected one model and output limit per policy");
  return {
    inputTokens,
    paddedTokens,
    outputLimit,
    maximumNanoUsd: cost(model, paddedTokens, outputLimit),
  };
}

export function confirmationReadiness(
  { report: split, confirmationInputs }: Split,
  policy: Arm,
  deployedTokens: number,
  challengerTokens: number,
) {
  const { arms, draws, minimumStarts } = confirmationPlan;
  // The four-arm adaptive pilot cannot replace a deployed/challenger pair.
  const { capNanoUsd } = savedOptions.parse({
    arms: ["deployed", policy],
    draws,
    capNanoUsd: standardCapNanoUsd,
  });
  const reference = requestsFor(confirmationInputs, "deployed");
  const variant = requestsFor(confirmationInputs, policy);
  const changedRequests = variant.filter(({ request }, i) => {
    const other = reference[i];
    if (!other) throw Error("Unpaired confirmation request");
    return digest(request) !== digest(other.request);
  }).length;
  const deployed = estimate(reference, deployedTokens);
  const challenger = estimate(variant, challengerTokens);
  const { eligible } = split.confirmation;
  const { requiredAttempts, attemptLimit, startUpperBound, groupsIfAllScore } =
    split.confirmationFeasibility;
  const perBallot =
    deployed && challenger && (deployed.maximumNanoUsd + challenger.maximumNanoUsd) * draws;
  const reasons: string[] = [];
  if (split.status !== "separate") reasons.push(split.status);
  if (requiredAttempts > attemptLimit) reasons.push("attempt-limit");
  if (startUpperBound < minimumStarts) reasons.push("start-limit");
  // With spare ballots an unscored time bridge could split one group.
  if (eligible === minimumStarts && groupsIfAllScore === 1) reasons.push("single-group");
  if (eligible && !changedRequests) reasons.push("identical-requests");
  if (perBallot && perBallot * eligible > capNanoUsd) reasons.push("estimated-cap");
  return {
    version: 1,
    apiCalls: 0,
    costUsd: 0,
    status: reasons.length ? "stop" : "review",
    reasons,
    split,
    arms,
    draws,
    challenger: policy,
    changedRequests,
    maxBallotsByAttempts: Math.floor(attemptLimit / (arms * draws)),
    maxNonStartingBallots: startUpperBound < minimumStarts ? null : eligible - minimumStarts,
    estimate: perBallot
      ? {
          assumption:
            "Each policy uses its own constant input estimate for every ballot. Includes padding and full output limits.",
          deployed,
          challenger,
          capNanoUsd,
          requiredNanoUsd: perBallot * eligible,
          maxBallotsByCost: Math.floor(capNanoUsd / perBallot),
        }
      : null,
  };
}
