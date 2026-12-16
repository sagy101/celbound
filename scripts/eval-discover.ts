import { deriveStarts } from "../src/features/discover/evaluation/derive-starts";
import { poolScreen } from "../src/features/discover/evaluation/pool-screen";
import { rivalSwaps } from "../src/features/discover/evaluation/rival-swaps";
import { verifyOrderPilot, verifyOrderStability, verifyTradeoffPilot } from "./order-report";
import { poolReport } from "./pool-report";
import { readPairedRun, readPilotRun } from "./evaluation-run";
import { privateInput, privateManifest } from "./evaluation-files";
import { releaseCoverage } from "../src/features/preview/release-coverage";
import { adaptiveSample } from "./adaptive-sample";
import { pilotReadiness } from "../src/features/discover/evaluation/pilot-readiness";
import { pilotInputs } from "./pilot-inputs";
import { confirmation } from "./confirm-discover";
import { verifyStories } from "../src/features/discover/evaluation/story-results";
import { inWorktree } from "../src/lib/in-worktree";
import { archiveExperiment } from "../src/features/discover/evaluation/archive-example";
import { wildcardExperiment } from "../src/features/discover/evaluation/wildcard-experiment";
import { storyExperiment } from "../src/features/discover/evaluation/story-experiment";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { digest, freeze } from "../src/features/discover/evaluation/snapshot";
import { simulate } from "../src/features/discover/evaluation/simulate";
import { audience, audiencePreview } from "../src/features/discover/evaluation/audience";
import { syntheticTrial } from "../src/features/discover/evaluation/synthetic-trial";
import {
  assign,
  syntheticCalendar,
  verifyAssignment,
} from "../src/features/discover/evaluation/trial-assignment";
import { trial, verifiedTrial } from "../src/features/discover/evaluation/trial";
import { finished } from "../src/features/discover/evaluation/finished";
import { feedback } from "../src/features/discover/evaluation/feedback";
import { checkSplit, inspectSplit } from "../src/features/discover/evaluation/split";
import { confirmationReadiness } from "../src/features/discover/evaluation/confirmation-readiness";
import { pilot } from "../src/features/discover/evaluation/pilot";
import { compareInputs } from "../src/features/discover/evaluation/inputs";
import { recordedReport, report } from "../src/features/discover/evaluation/report";
import { arm } from "../src/features/discover/evaluation/budget";
import { pairedReport } from "../src/features/discover/evaluation/paired-report";
import { markdown, pairedMarkdown } from "../src/features/discover/evaluation/report-markdown";
import { replay } from "../src/features/discover/evaluation/replay";
import { examples, examplesOutcomes } from "../src/features/discover/evaluation/synthetic";

function paired(mode: string | undefined) {
  return mode === "--paired" || mode === "--paired-json";
}

function parseObject(text: string) {
  return z.record(z.string(), z.json()).parse(JSON.parse(text));
}

function syntheticObject(file: string) {
  return parseObject(readFileSync(file, "utf8"));
}

function privateObject(path: string) {
  return parseObject(privateInput(path));
}

function evidence(files: string[]) {
  const [arm, receipt, recording] = z.tuple([z.string(), z.string(), z.string()]).parse(files);
  return { arm, receipt: privateObject(receipt), recorded: privateObject(recording) };
}

function reporting(mode: string | undefined) {
  return mode === "--report" || mode === "--report-json";
}

function save(output: string, input: object) {
  const parent = realpathSync(dirname(output));
  const location = join(parent, basename(output));
  if (inWorktree(parent) || location.startsWith(process.cwd() + "/"))
    throw Error("Keep snapshots outside the repository");
  writeFileSync(location, JSON.stringify(input) + "\n", { flag: "wx", mode: 0o600 });
}

function assignment(mode: string | undefined) {
  return mode === "--assign-synthetic" || mode === "--verify-assignment-synthetic";
}

function rehearse(mode: string, path: string, output?: string) {
  const calendar = output ? syntheticObject(path) : syntheticCalendar();
  const destination = output ?? path;
  const schedule =
    mode === "--assign-synthetic"
      ? assign(calendar)
      : verifyAssignment(calendar, syntheticObject(destination));
  if (mode === "--assign-synthetic") save(destination, schedule);
  const { version, source, pairs, skipped } = schedule;
  const editions = pairs.flat();
  return {
    version,
    source,
    study: "assignment",
    apiCalls: 0,
    costUsd: 0,
    sha256: digest(schedule),
    pairs: pairs.length,
    local: editions.filter((e) => e.assigned === "local").length,
    claude: editions.filter((e) => e.assigned === "claude").length,
    skipped,
  };
}

function usage(): never {
  throw Error(
    "Usage: eval:discover --offline | --rival-swaps | --verify-tradeoff-pilot <directory> <result-sha256> | --order-stability <directory> <result-sha256> | --pool-screen <manifest> | --verify-pool-screen <directory> | --verify-order-pilot <directory> <result-sha256> | --release-coverage | --simulate | --stories-synthetic | --verify-stories <directory> | --archive-synthetic | --wildcard-synthetic | --assign-synthetic or --verify-assignment-synthetic [calendar] <schedule> | --trial-synthetic [file [calendar schedule]] | --derive-starts <development> <actions> <output> | --check-split <development> <confirmation> [families] | --check-confirmation <development> <confirmation> <families> <challenger> <deployed-token-count> <challenger-token-count> | --confirm or --confirm-json <development> <confirmation> <families> <challenger> <capture-directory> (--actions <actions> or <legacy-labels>) | --pilot-readiness <originals...> | --adaptive-sample or --verify-adaptive-sample <directory> <originals...> | --pilot <output> <manifest> [more manifests...] | --inputs <manifest> [more manifests...] | --freeze <cases> <manifest> | --replay <manifest> [outcomes] | --audience-preview <manifest> | --audience <manifest> [outcomes] | --feedback <manifest> [outcomes] | --finished <manifest> <completions> | --report <manifest> [outcomes [receipt recording]] | --report-json <manifest> [outcomes [receipt recording]] | --paired or --paired-json <manifest> <labels> --run <directory> <incumbent> <challenger> | --paired or --paired-json <manifest> <labels> <incumbent> <receipt> <recording> <challenger> <receipt> <recording> [--summary <file>]",
  );
}

function pairedResults(path: string, labels: string, extra: string[]) {
  if (extra[0] === "--run") {
    const [, directory, incumbent, challenger] = z
      .tuple([z.literal("--run"), z.string().min(1), arm, arm])
      .parse(extra);
    const run = readPairedRun(directory, incumbent, challenger);
    return pairedReport(
      privateManifest(path),
      privateObject(labels),
      run.incumbent,
      run.challenger,
      run.summary,
    );
  }
  const summary = extra.length === 8 && extra[6] === "--summary" && extra[7];
  if (!summary && extra.length !== 6) throw Error("Invalid paired report options");
  return pairedReport(
    privateManifest(path),
    privateObject(labels),
    evidence(extra.slice(0, 3)),
    evidence(extra.slice(3, 6)),
    summary ? privateObject(summary) : undefined,
  );
}

async function replayResults(
  mode: string,
  path: string,
  output: string | undefined,
  extra: string[],
) {
  if (extra.length && !(reporting(mode) && extra.length === 2)) usage();
  const input = privateManifest(path);
  const outcomes = privateObject(output ?? path + ".outcomes.json");
  if (reporting(mode)) {
    const [receipt, recording] = extra;
    const summary =
      receipt !== undefined && recording !== undefined
        ? await recordedReport(input, outcomes, privateObject(receipt), privateObject(recording))
        : await report(input, outcomes);
    return mode === "--report" ? markdown(summary) : summary;
  }
  if (mode === "--feedback") return feedback(input, outcomes);
  if (mode === "--audience")
    return {
      source: "local",
      apiCalls: 0,
      costUsd: 0,
      audience: await audience(input, outcomes),
    };
  return { source: "replay", ...(await replay(input, outcomes)) };
}

function setupPool(path: string) {
  const { manifest, labels, references } = poolScreen();
  save(path, manifest);
  return {
    scope: "fictional",
    apiCalls: 0,
    costUsd: 0,
    sha256: manifest.sha256,
    labelsHash: digest(labels),
    references,
  };
}

async function deriveLabels(path: string, actions: string, destination: string) {
  const input = privateManifest(path);
  const source = privateObject(actions);
  const { labels, evidenceHash } = await deriveStarts(input, source, Date.now());
  save(destination, labels);
  return {
    evidenceHash,
    labelsHash: digest(labels),
    editions: labels.outcomes.length,
    starts: labels.outcomes.filter((row) => row.start).length,
  };
}

async function checkConfirmation(development: string, holdout: string, extra: string[]) {
  const count = z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number);
  const [families, variant, deployed, challenger] = z
    .tuple([z.string().min(1), arm, count, count])
    .parse(extra);
  const split = await inspectSplit(
    privateManifest(development),
    privateManifest(holdout),
    privateInput(families),
  );
  return confirmationReadiness(split, variant, deployed, challenger);
}

async function pilotCommand(mode: string, files: string[]) {
  if (!files[0]) usage();
  if (mode === "--pilot-readiness")
    return pilotReadiness((await pilot(pilotInputs(files))).manifest);
  const [path, ...originals] = files;
  if (!originals[0]) usage();
  const { manifest, counts } = await pilot(pilotInputs(originals, path));
  if (mode === "--pilot") {
    save(path, manifest);
    return counts;
  }
  return adaptiveSample(manifest, path, mode === "--verify-adaptive-sample");
}

function trialCommand([path, calendar, ...extra]: string[]) {
  if (path === undefined) return trial(syntheticTrial());
  if (!path) usage();
  if (!calendar && !extra.length) return trial(syntheticObject(path));
  if (!calendar || extra.length !== 1 || !extra[0]) usage();
  return verifiedTrial(syntheticObject(path), syntheticObject(calendar), syntheticObject(extra[0]));
}

async function standalone(mode: string, [path, output, ...extra]: string[]) {
  // Offline and simulation accept empty paths. Simulation still rejects extra arguments.
  if (!path && !output) {
    if (mode === "--simulate" && !extra.length) return simulate();
    if (mode === "--offline") {
      const input = freeze(examples());
      return { source: "synthetic", ...(await replay(input, examplesOutcomes(input))) };
    }
  }
  if (path !== undefined) usage();
  if (mode === "--rival-swaps")
    return { scope: "fictional", apiCalls: 0, costUsd: 0, ...(await rivalSwaps()) };
  if (mode === "--release-coverage") return releaseCoverage(readFileSync(0, "utf8"));
  if (mode === "--archive-synthetic") return archiveExperiment();
  if (mode === "--wildcard-synthetic") return wildcardExperiment();
  if (mode === "--stories-synthetic") return storyExperiment();
  usage();
}

async function evidenceCommand(mode: string, path: string, second: string, extra: string[]) {
  if (paired(mode)) {
    const result = await pairedResults(path, second, extra);
    return mode === "--paired" ? pairedMarkdown(result) : result;
  }
  if (mode === "--check-confirmation") return checkConfirmation(path, second, extra);
  if (mode === "--check-split" && extra.length <= 1)
    return checkSplit(
      privateManifest(path),
      privateManifest(second),
      extra[0] === undefined ? undefined : privateInput(extra[0]),
    );
  if (mode === "--derive-starts" && extra.length === 1 && extra[0])
    return deriveLabels(path, second, extra[0]);
  if (extra.length) usage();
  if (mode === "--verify-tradeoff-pilot") return verifyTradeoffPilot(path, second);
  if (mode === "--order-stability") return verifyOrderStability(path, second);
  if (mode === "--verify-order-pilot") return verifyOrderPilot(path, second);
  if (mode === "--finished") return finished(privateManifest(path), privateObject(second));
  if (mode === "--freeze") {
    const input = freeze(z.array(z.json()).parse(JSON.parse(privateInput(path))));
    save(second, input);
    return { sha256: input.sha256, cases: input.cases.length };
  }
  usage();
}

async function evaluate([mode, ...args]: string[]) {
  if (!mode) usage();
  if (mode === "--confirm" || mode === "--confirm-json") return confirmation(mode, args);
  if (mode === "--trial-synthetic") return trialCommand(args);
  if (
    mode === "--pilot" ||
    mode === "--pilot-readiness" ||
    mode === "--adaptive-sample" ||
    mode === "--verify-adaptive-sample"
  )
    return pilotCommand(mode, args);

  if (!args[0]) return standalone(mode, args);
  const [path, output, ...extra] = args;
  if (assignment(mode) && !extra.length) return rehearse(mode, path, output);
  if (mode === "--inputs")
    return compareInputs(privateManifest(path), ...args.slice(1).map(privateManifest));
  if (reporting(mode) || mode === "--feedback" || mode === "--audience" || mode === "--replay")
    return replayResults(mode, path, output, extra);
  if (mode === "--audience-preview" && !output && !extra.length)
    return audiencePreview(privateManifest(path));
  if (output === undefined) {
    if (mode === "--pool-screen") return setupPool(path);
    if (mode === "--verify-pool-screen") return poolReport(path);
    if (mode === "--verify-stories") {
      const { reservation, recording, summary } = readPilotRun(path, "story");
      return verifyStories(reservation, recording, summary);
    }
  }
  if (!output) usage();
  return evidenceCommand(mode, path, output, extra);
}

try {
  const result = await evaluate(process.argv.slice(2));
  if (result !== undefined)
    console.log(typeof result === "string" ? result : JSON.stringify(result, null, 2));
} catch (error) {
  if (process.argv[2] === "--check-confirmation") {
    console.error(
      "Use --check-confirmation <development> <confirmation> <families> <challenger> <deployed-token-count> <challenger-token-count> with private files and positive counts.",
    );
    process.exitCode = 1;
  } else if (process.argv[2] === "--confirm" || process.argv[2] === "--confirm-json") {
    console.error(
      "Cannot verify the private confirmation files. Check the split, challenger, capture and outcomes.",
    );
    process.exitCode = 1;
  } else if (
    process.argv[2] === "--verify-order-pilot" ||
    process.argv[2] === "--verify-tradeoff-pilot" ||
    process.argv[2] === "--order-stability"
  ) {
    console.error(
      "Cannot verify the fictional order study. Check the complete capture and original result digest.",
    );
    process.exitCode = 1;
  } else if (process.argv[2] === "--pool-screen" || process.argv[2] === "--verify-pool-screen") {
    console.error(
      "Cannot prepare or verify the fictional pool screen. Use a new file outside Git or a complete private capture.",
    );
    process.exitCode = 1;
  } else if (process.argv[2] === "--verify-stories") {
    console.error("Cannot verify the private story pilot files.");
    process.exitCode = 1;
  } else if (assignment(process.argv[2])) {
    console.error(
      "Cannot save or verify the synthetic assignment. Use a new destination outside Git and the original calendar for verification.",
    );
    process.exitCode = 1;
  } else if (paired(process.argv[2])) {
    console.error(
      "Cannot validate paired report. Check the manifest, labels and receipts. Use --run with a private directory and two policy names, or pass each name, receipt and recording with an optional --summary.",
    );
    process.exitCode = 1;
  } else if (reporting(process.argv[2])) {
    console.error("Cannot read or validate the report manifest and outcomes");
    process.exitCode = 1;
  } else if (process.argv[2] === "--trial-synthetic") {
    console.error("Cannot read or validate the synthetic trial");
    process.exitCode = 1;
  } else if (error instanceof z.ZodError || error instanceof SyntaxError) {
    console.error("Invalid evaluation JSON or schema");
    process.exitCode = 1;
  } else if (error instanceof Error && "syscall" in error) {
    console.error("Cannot read or write evaluation files. Check the paths and permissions.");
    process.exitCode = 1;
  } else if (error instanceof Error) {
    console.error(error.message);
    process.exitCode = 1;
  } else throw error;
}
