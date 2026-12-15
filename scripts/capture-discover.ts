import { createHash } from "node:crypto";
import { runOrderPilot } from "./order-pilot";
import { ComparisonError } from "./anthropic-comparison";
import { PrivateInputError } from "./evaluation-files";
import { budgetStatus, createLedger, reserveRun, settleRun } from "./evaluation-ledger";
import { runCapture, runStoryPilot } from "./paid-comparison";

function ledger() {
  const path = process.env.CELBOUND_EVAL_LEDGER;
  if (!path) throw new ComparisonError("Set CELBOUND_EVAL_LEDGER to the private study ledger.");
  return path;
}

async function main(args: string[]) {
  if (args.length === 1 && args[0] === "--init-budget") return createLedger(ledger());
  if (args.length === 1 && args[0] === "--budget-status") return budgetStatus(ledger());

  const key = process.env.Claude_API_KEY;
  if (!key?.trim()) throw new ComparisonError("Missing Claude_API_KEY.");
  const path = ledger();
  if (!budgetStatus(path).remainingNanoUsd)
    throw new ComparisonError("Evaluation budget exhausted.");
  // Count and validate the whole run first. On interruption the committed
  // reservation survives, even if there was no final receipt to reconcile.
  let id = "";
  function hold(directory: string, maximum: number) {
    id = createHash("sha256").update(directory).digest("hex");
    reserveRun(path, id, maximum);
  }
  const run =
    args[0] === "--order-pilot" || args[0] === "--tradeoff-pilot"
      ? runOrderPilot
      : args[0] === "--stories-pilot"
        ? runStoryPilot
        : runCapture;
  const summary = await run(args, key, fetch, hold);
  const usage = "accounting" in summary ? summary.accounting : summary;
  if (usage.uncertain === 0) settleRun(path, id, usage.chargedNanoUsd);
  return summary;
}

try {
  console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2));
} catch (error) {
  if (error instanceof ComparisonError || error instanceof PrivateInputError)
    console.error(error.message);
  console.error(
    "Capture stopped. Check private inputs, budget and any existing reservation before a new run.",
  );
  process.exitCode = 1;
}
