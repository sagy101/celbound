import { z } from "zod";
import { arm } from "../src/features/discover/evaluation/budget";
import { confirmationClock } from "../src/features/discover/evaluation/confirmation-clock";
import { confirmationPlan } from "../src/features/discover/evaluation/confirmation-feasibility";
import { deriveStarts } from "../src/features/discover/evaluation/derive-starts";
import { preparePairedReport } from "../src/features/discover/evaluation/paired-report";
import { receiptSchema } from "../src/features/discover/evaluation/recording";
import { pairedMarkdown, comparison } from "../src/features/discover/evaluation/report-markdown";
import { createHash } from "node:crypto";
import { inspectSplit } from "../src/features/discover/evaluation/split";
import { privateInput, privateManifest } from "./evaluation-files";
import { readPairedRun } from "./evaluation-run";

function read(path: string) {
  return z.record(z.string(), z.json()).parse(JSON.parse(privateInput(path)));
}

export async function confirmation(mode: string, args: (string | undefined)[]) {
  const asOf = Date.now();
  const path = z.string().min(1);
  const common = [path, path, path, arm.exclude(["deployed"]), path] as const;
  const [dev, hold, families, challenger, dir, source, actions] = z
    .union([
      z.tuple([...common, path.refine((file) => file !== "--actions")]),
      z.tuple([...common, z.literal("--actions"), path]),
    ])
    .parse(args);
  const development = privateManifest(dev);
  const input = privateManifest(hold);
  const mapping = privateInput(families);
  const { report: split, assignments } = await inspectSplit(development, input, mapping);
  // An unusable split must not open the outcome file or inspect the recordings.
  if (split.status !== "separate") {
    console.error("Confirmation split is " + split.status + ". Run --check-split before scoring.");
    process.exitCode = 1;
    return;
  }
  const { requiredAttempts, attemptLimit } = split.confirmationFeasibility;
  if (requiredAttempts > attemptLimit) {
    console.error(
      String(requiredAttempts) +
        " attempts exceed the limit of " +
        String(attemptLimit) +
        ". Run --check-split before scoring.",
    );
    process.exitCode = 1;
    return;
  }
  const clock = confirmationClock(input, asOf);
  if (!clock.mature) {
    console.error("Wait for 14 days of follow-up after the last publication before scoring.");
    process.exitCode = 1;
    return;
  }
  const { incumbent, challenger: variant, summary } = readPairedRun(dir, "deployed", challenger);
  for (const evidence of [incumbent, variant]) {
    const { run, draws, arm } = receiptSchema.parse(evidence.receipt).plan;
    if (
      !run ||
      draws !== confirmationPlan.draws ||
      run.arms.length !== confirmationPlan.arms ||
      evidence.arm !== arm
    )
      throw Error("Expected one matched three-draw comparison");
  }
  if (!clock.capture.safeParse(summary).success) {
    console.error("Capture must fall between the last publication and scoring.");
    process.exitCode = 1;
    return;
  }
  const score = await preparePairedReport(input, incumbent, variant, summary, assignments);
  const { labels: outcomes, evidenceHash } =
    actions === undefined
      ? { labels: read(source), evidenceHash: null }
      : await deriveStarts(input, read(actions), asOf, development);
  clock.labels.parse(outcomes);
  const { againstLocal, ...paired } = await score(outcomes);
  if (!againstLocal) throw Error("Missing local comparison");
  const scoredStarts = paired.local?.count ?? 0;
  const minimum = confirmationPlan.minimumStarts;
  const confirmation = {
    development: development.sha256,
    actionEvidence: evidenceHash,
    families: createHash("sha256").update(mapping).digest("hex"),
    split,
    scoredStarts,
    minimum,
    minimumStartsMet: scoredStarts >= minimum,
    againstLocal,
  };
  if (mode === "--confirm-json") return { ...paired, confirmation };
  return (
    pairedMarkdown(paired) +
    "\n\n## Held-out comparison\n\n" +
    String(scoredStarts) +
    " of " +
    String(minimum) +
    " required starts scored. Related releases share a group even across separate windows.\n\n" +
    comparison(againstLocal, "for " + challenger + " minus local") +
    "\n\nDevelopment SHA-256 · " +
    development.sha256 +
    "\n\nFamily evidence SHA-256 · " +
    confirmation.families +
    "\n\n" +
    (evidenceHash === null
      ? "Supplied labels · No independent action evidence was checked."
      : "Action evidence SHA-256 · " + evidenceHash)
  );
}
