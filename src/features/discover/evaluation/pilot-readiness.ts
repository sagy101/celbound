import { confirmationFeasibility } from "./confirmation-feasibility";
import { compareInputs } from "./inputs";
import { pilotLimit } from "./pilot";
import { verify, type Frozen } from "./snapshot";

// Only the chronological, deduplicated output of pilot() belongs here.
// A distinct edition may present exactly the same request as another series.
export async function pilotReadiness(frozen: Frozen) {
  verify(frozen);
  const included = frozen.cases.length;
  const { ballots, distinctRequests } = await compareInputs(frozen);
  if (!included || included > pilotLimit || ballots !== included)
    throw Error("Expected eligible pilot editions");

  // Count known catalog, series and time links without assuming any family
  // assignment. Verified families could join more groups in a held-out test.
  const { publishableSeries, startUpperBound, groupsIfAllScore } = confirmationFeasibility(
    frozen,
    frozen.cases,
    new Map<number, number>(),
  );
  return {
    version: 1,
    included,
    remaining: pilotLimit - included,
    distinctDeployedRequests: distinctRequests.deployed,
    publishableSeries,
    startUpperBound,
    groupsIfAllScoreIgnoringFamilies: groupsIfAllScore,
    familyEvidence: "unverified",
  };
}
