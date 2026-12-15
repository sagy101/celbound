import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { getSnapshot } from "../src/integrations/myepisodes/snapshot.ts";
import {
  outputDirectory,
  publishSnapshot,
  readPrivateKey,
} from "../src/integrations/myepisodes/private-files.ts";

const usage = "pnpm snapshot:myepisodes --out NEW_PRIVATE_DIRECTORY";
async function main() {
  const { values } = parseArgs({ options: { out: { type: "string" }, help: { type: "boolean" } } });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (!values.out?.trim()) throw new Error(usage);
  const out = outputDirectory(values.out);
  const key = readPrivateKey(join(homedir(), ".config/tracktv/myepisodes.key"));
  const snapshot = await getSnapshot(key);
  publishSnapshot(out, snapshot);
  if (!snapshot.report.complete) {
    console.error(
      "Reconciliation needs review. See reconciliation.json in the requested output directory.",
    );
    process.exitCode = 2;
  } else
    console.log(
      "Snapshot reconciled. The output directory contains shows.csv, episodes.csv and reconciliation.json.",
    );
}
try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Snapshot failed");
  process.exitCode = 1;
}
