import type { Snapshot } from "./snapshot";

export const policies = ["anilist", "none", "mal", "blend", "malRaw"] as const;

// Exploratory defaults. Freeze the release-cohort prior and support threshold on development data.
const prior = 70;
export const priorWeight = 1000;
type Title = Snapshot["candidates"][number];

export function belowPriorWeight(c: Title) {
  return c.mal !== undefined && c.mal.votes < priorWeight;
}

function weightedMal({ mean, votes }: NonNullable<Title["mal"]>) {
  // Keep hundredths exact through the vote sum so equal scores share one rounding.
  const hundredths = Math.round(mean * 100);
  const total = hundredths * votes + prior * 10 * priorWeight;
  if (hundredths / 100 === mean && Number.isSafeInteger(total))
    return total / (10 * (votes + priorWeight));
  return (mean * 10 * votes + prior * priorWeight) / (votes + priorWeight);
}

export function adjusted(c: Title, policy: (typeof policies)[number]) {
  if (policy === "anilist") return c.quality;
  if (policy === "none") return 0;
  if (policy === "malRaw") return c.mal ? c.mal.mean * 10 : prior;
  const score = c.mal ? weightedMal(c.mal) : prior;
  if (policy === "mal") return score;
  if (!c.mal) return c.quality || prior;
  return c.quality ? 0.75 * c.quality + 0.25 * score : score;
}
