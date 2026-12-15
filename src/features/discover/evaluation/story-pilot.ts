import { preflight, reserve, type Provider, type Reservation } from "./budget";
import { matchedDraws } from "./draw-schedule";
import { execute } from "./compare";
import { storyPlan, draws, contrastCount } from "./story-plan";
import { storyResults } from "./story-results";

type Sample = Awaited<ReturnType<typeof execute>>;
type Draw = Sample["draw"];

export async function storyPilot(
  provider: Provider,
  ledger: string,
  checkpoint: (result: Sample) => void,
) {
  const plan = storyPlan();
  const { cases, run } = plan;
  const plans = [];
  let reservedNanoUsd = 0;
  for (const { rows } of cases) {
    const held = [];
    for (const row of rows) {
      const forward = await preflight(row.forward, provider);
      const reverse = await preflight(row.reverse, provider);
      reservedNanoUsd += (forward.maximum + reverse.maximum) * draws;
      held.push({ forward, reverse });
    }
    plans.push(held);
  }
  reserve(ledger, run.fingerprint, reservedNanoUsd, run.attempts, 100_000_000);
  provider.reserveBudget?.(reservedNanoUsd);
  let chargedNanoUsd = 0;
  async function sample(held: Reservation) {
    const result = await execute(provider, held, 2);
    checkpoint(result);
    chargedNanoUsd += result.charged;
    return result.draw;
  }
  const runs = plans.map((held) => ({
    rows: held.map((row) => ({
      ...row,
      results: { forward: new Array<Draw>(), reverse: new Array<Draw>() },
    })),
  }));
  for (const { policy, ballot, round } of matchedDraws(runs, contrastCount, draws)) {
    const row = policy.rows[ballot];
    if (!row) throw Error("Missing story contrast");
    const swap = round % 2 === 1;
    const first = await sample(swap ? row.reverse : row.forward);
    const second = await sample(swap ? row.forward : row.reverse);
    const forward = swap ? second : first;
    const reverse = swap ? first : second;
    row.results.forward.push(forward);
    row.results.reverse.push(reverse);
  }
  const recording = runs.flatMap((run) => run.rows.map((row) => row.results));
  return {
    recording,
    summary: { ...storyResults(plan, recording), reservedNanoUsd, chargedNanoUsd },
  };
}
