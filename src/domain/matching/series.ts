interface Series {
  title: string;
  originalTitle?: string;
  year: number | null;
  animation: boolean;
}

function normalized(title: string) {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function names(series: Series) {
  return [series.title, series.originalTitle ?? ""].map(normalized).filter(Boolean);
}

type Candidate = Series & { id: number };

// Related titles are useful inbox suggestions, never automatic matches.
// Exact titles outrank partial ones even when the year and genre disagree.
export function rankSeries(source: Series, candidates: readonly Candidate[]) {
  const titles = names(source);
  return candidates
    .flatMap((candidate) => {
      const aliases = names(candidate);
      const exact = aliases.some((name) => titles.includes(name));
      const related = titles.some((t) => aliases.some((a) => a.includes(t) || t.includes(a)));
      if (!related) return [];
      const yearMatches = source.year !== null && source.year === candidate.year;
      const genreMatches = source.animation === candidate.animation;
      const score = (exact ? 4 : 1) + Number(yearMatches) + Number(genreMatches);
      return [{ id: candidate.id, score }];
    })
    .sort((a, b) => b.score - a.score);
}

export function matchSeries(source: Series, candidates: readonly Candidate[]) {
  const [best, runnerUp] = rankSeries(source, candidates);
  return best?.score === 6 && runnerUp?.score !== best.score ? best.id : null;
}
