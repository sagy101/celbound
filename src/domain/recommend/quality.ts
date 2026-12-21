export const rankingScoreLifetime = 24 * 3_600_000;

export function ratingBand(mean: number) {
  if (mean < 6) return "poor";
  if (mean < 7) return "ok";
  if (mean <= 8) return "good";
  if (mean <= 9) return "great";
  return "amazing";
}

// Relative evidence on the ballot's 100-point scale. The 1,000-vote prior
// follows the evaluation baseline. Never display this as a community rating.
const adjustment = { poor: -15, ok: -5, good: 0, great: 3, amazing: 5 };
export function rankingQuality(mean: number, votes: number) {
  const points = Math.max(0, Math.min(100, 10 * mean + adjustment[ratingBand(mean)]));
  const adjusted = 70 + (points - 70) * (votes / (votes + 1000));
  // Small vote fluctuations should not invalidate a paid ballot.
  return Math.round(adjusted * 10) / 10;
}

export function qualityFor(candidate: { quality: number; rankingQuality?: number | undefined }) {
  return candidate.rankingQuality ?? candidate.quality;
}
