import { rankingScoreLifetime } from "../../domain/recommend/quality";
import type { Rating } from "../../integrations/mal/client";

export interface ScoreCutoff {
  at: number;
  providers: string | null;
}

// Only public score facts from a completed display lookup survive in memory.
// The section key binds the full edition. Never reuse a pre-consent read in a new interval.
interface Entry {
  key: string;
  providers: string | null;
  score: { mean: number; votes: number; at: number };
}

const recent = new Map<number, Entry>();
const limit = 256;

export function rememberRating(
  animeId: number,
  key: string,
  rating: Rating | null,
  providers: string | null,
) {
  recent.delete(animeId);
  if (!rating) return;
  if (recent.size >= limit) {
    const oldest = recent.keys().next().value;
    if (oldest !== undefined) recent.delete(oldest);
  }
  const { mean, votes } = rating;
  recent.set(animeId, { key, providers, score: { mean, votes, at: Date.now() } });
}

export function recentRating(animeId: number, cutoff: ScoreCutoff) {
  const entry = recent.get(animeId);
  if (!entry || entry.score.at > cutoff.at) return;
  if (entry.providers !== cutoff.providers || cutoff.at - entry.score.at >= rankingScoreLifetime) {
    recent.delete(animeId);
    return;
  }
  return entry;
}
