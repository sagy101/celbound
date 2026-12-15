import type { z } from "zod";
import type { trialInput } from "./trial-input";

interface Observation {
  first: { at: number };
  outcome?: z.infer<typeof trialInput>["outcomes"][number] | undefined;
}

const day = 86400000;
function metric(eligible: number, hits: number, pending: number) {
  return { eligible, hits, pending, rate: eligible ? hits / eligible : null };
}
export function observedOutcomes(titles: Observation[]) {
  let eligible = 0,
    starts = 0,
    matureStarters = 0,
    continued = 0,
    adds14 = 0,
    dismissals14 = 0,
    earlyDrops14 = 0;
  for (const { first, outcome } of titles) {
    const deadline = first.at + 14 * day;
    if (!outcome || outcome.followedThrough < deadline) continue;
    eligible++;
    const { addedAt, dismissedAt, earlyDropAt, start, continuation } = outcome;
    if (addedAt !== null && addedAt <= deadline) adds14++;
    if (dismissedAt !== null && dismissedAt <= deadline) dismissals14++;
    if (earlyDropAt !== null && earlyDropAt <= deadline) earlyDrops14++;
    if (!start || start.at > deadline) continue;
    starts++;
    const followUp = first.at + 30 * day;
    if (outcome.followedThrough < followUp) continue;
    matureStarters++;
    if (continuation && continuation.at <= followUp) continued++;
  }
  return {
    starts14: metric(eligible, starts, titles.length - eligible),
    continuation30: metric(matureStarters, continued, starts - matureStarters),
    adds14,
    dismissals14,
    earlyDrops14,
  };
}
