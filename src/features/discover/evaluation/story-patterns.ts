// Hand-coded labels used only for fictional histories and setups.
const vocabulary = [
  "hopeful tone",
  "deliberate pace",
  "urgent pace",
  "investigation",
  "ensemble",
  "solo",
  "episodic",
] as const;

export interface History {
  family: number; // Canonical across related seasons, aliases and repeat plays.
  signal: "liked" | "disliked" | null;
  patterns: readonly (typeof vocabulary)[number][];
}

export function storyPatterns(history: readonly History[]) {
  return vocabulary
    .flatMap((pattern) => {
      const families = new Set<number>();
      const signals = new Set<NonNullable<History["signal"]>>();
      for (const row of history) {
        if (row.signal === null || !row.patterns.includes(pattern)) continue;
        families.add(row.family);
        signals.add(row.signal);
      }
      if (families.size < 3) return [];
      const direction = signals.size > 1 ? "mixed" : signals.has("liked") ? "positive" : "negative";
      return [{ pattern, direction, support: families.size }];
    })
    .sort((a, b) => b.support - a.support)
    .slice(0, 4)
    .map(({ pattern, direction }) => ({ pattern, direction }));
}
