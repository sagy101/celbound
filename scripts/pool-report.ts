import { pairedReport } from "../src/features/discover/evaluation/paired-report";
import { poolScreen } from "../src/features/discover/evaluation/pool-screen";
import { attachRecording } from "../src/features/discover/evaluation/recording";
import { replay } from "../src/features/discover/evaluation/replay";
import { readPairedRun } from "./evaluation-run";

// Keep the model's raw choice separate from the final, locally selected six.
export async function poolReport(directory: string) {
  const { manifest, labels, references } = poolScreen();
  const { incumbent, challenger, summary } = readPairedRun(directory, "deployed", "adaptive");
  const comparison = await pairedReport(manifest, labels, incumbent, challenger, summary);
  if (
    comparison.capture?.policies !== 2 ||
    comparison.drawsPerBallot !== 3 ||
    comparison.eligibleStarts !== references.length
  )
    throw Error("Incomplete fictional comparison");

  async function positions(policy: typeof incumbent) {
    const recording = attachRecording(manifest, labels, policy.receipt, policy.recorded);
    const result = await replay(manifest, recording);
    return result.cases.map((row, i) => {
      const outcome = recording.outcomes[i];
      const reference = references[i];
      const slots = manifest.slots[i];
      if (!outcome || !reference || !slots || row.draws.length !== 3)
        throw Error("Incomplete fictional ballot");
      const slot = slots.indexOf(reference.target);
      if (slot < 0) throw Error("Missing fictional target");
      return {
        ...reference,
        slot: slot + 1,
        shortlisted: row.shortlisted,
        local: row.personalized,
        popularity: row.popularity,
        draws: row.draws.map(({ failure, rank, ranking }, j) => {
          const answer = outcome.draws[j];
          if (!answer) throw Error("Missing draw");
          return {
            raw: "order" in answer ? answer.order.indexOf(slot + 1) + 1 : null,
            rank,
            failure,
            ranking,
          };
        }),
      };
    });
  }
  const deployed = await positions(incumbent);
  const adaptive = await positions(challenger);
  const rows = deployed.map(({ draws, ...row }, i) => {
    const other = adaptive[i];
    if (other?.caseId !== row.caseId) throw Error("Unpaired fictional ballot");
    return { ...row, deployed: draws, adaptive: other.draws };
  });
  return { ...comparison, scope: "fictional", rows };
}
