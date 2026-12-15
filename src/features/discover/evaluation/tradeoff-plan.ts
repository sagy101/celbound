import { rankingApiVersion } from "../../../integrations/anthropic/client";
import { generationTimeoutMs, requestFor } from "./budget";
import { comparisonBallots } from "./inputs";
import { digest } from "./snapshot";
import { tradeoffScreen } from "./tradeoff-screen";

export const tradeoffAttempts = 64;
const presentations = ["original", "swapped"] as const;
const arms = ["deployed", "adaptive"] as const;

// Run every catalog before revisiting one. Cross the starting presentation
// and arm twice per pass, reversing both for each catalog on the second pass.
export async function tradeoffPlan() {
  const { manifest, references } = tradeoffScreen();
  const ballots = await comparisonBallots(manifest);
  const steps = ([0, 1] as const).flatMap((repeat) =>
    ballots.flatMap(({ index, input }) => {
      const pair = references[index];
      const slots = manifest.slots[index];
      if (!pair || !slots) throw Error("Missing tradeoff catalog");
      const clean = slots.indexOf(pair.clean);
      const conflict = slots.indexOf(pair.conflict);
      if (clean < 0 || conflict < 0 || clean === conflict) throw Error("Missing contender");
      const lead = index < 4 ? repeat : 1 - repeat;
      const originalFirst = index % 2 === lead;
      const deployedFirst = Math.floor(index / 2) % 2 === lead;
      const sequence = originalFirst ? presentations : presentations.toReversed();
      const policies = deployedFirst ? arms : arms.toReversed();
      return sequence.flatMap((name) => {
        const map = slots.map((_, i) => i);
        if (name === "swapped") {
          map[clean] = conflict;
          map[conflict] = clean;
        }
        const candidates = map.map((source, i) => {
          const candidate = input.candidates[source];
          if (!candidate) throw Error("Missing tradeoff slot");
          return { ...candidate, slot: i + 1 };
        });
        const ballot = { ...input, candidates };
        return policies.map((policy) => ({ index, name, repeat, map, ballot, policy }));
      });
    }),
  );
  if (steps.length !== tradeoffAttempts) throw Error("Incomplete tradeoff schedule");
  return steps.map((step, attempt) => {
    const { index, name, repeat, map, ballot, policy } = step;
    const request = requestFor(ballot, policy);
    const hash = digest({
      study: "tradeoff-v1",
      manifest: manifest.sha256,
      attempt,
      index,
      name,
      repeat,
      policy,
      map,
      request,
      rankingApiVersion,
      generationTimeoutMs,
    });
    return { ...step, request, hash };
  });
}
export type TradeoffPlan = Awaited<ReturnType<typeof tradeoffPlan>>;
