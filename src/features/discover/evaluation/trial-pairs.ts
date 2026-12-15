import { observationGroups } from "./observation-groups";
import { add, summarize, type Totals } from "./trial-estimates";

interface Rate {
  eligible: number;
  hits: number;
  pending: number;
}
interface Arm {
  titles: number;
  starts14: Rate;
  continuation30: Rate;
}
interface Pair {
  local: Arm;
  claude: Arm;
  first: number;
  last: number;
  related: Set<number>;
}

// Editions have at most six titles. Every possible fraction is exact in sixtieths.
const scale = 60;
const units = ({ hits, eligible }: Rate) => (hits * scale) / eligible;

function score(rows: Pair[], metric: "starts14" | "continuation30") {
  const days = metric === "starts14" ? 14 : 30;
  const differences: number[] = [];
  let excluded = 0,
    pending = 0;
  function observe(row: Pair) {
    const { local, claude } = row;
    if (!local.titles || !claude.titles) {
      excluded++;
      return null;
    }
    // Unresolved starts can still change the denominator of conditional continuation.
    if (local.starts14.pending || claude.starts14.pending) {
      pending++;
      return null;
    }
    if (metric === "continuation30" && (!local.starts14.hits || !claude.starts14.hits)) {
      excluded++;
      return null;
    }
    if (local[metric].pending || claude[metric].pending) {
      pending++;
      return null;
    }
    const delta = units(claude[metric]) - units(local[metric]);
    differences.push(delta);
    const value: Totals = {
      sum: delta,
      count: 1,
      local: { hits: local[metric].hits, eligible: local[metric].eligible },
      claude: { hits: claude[metric].hits, eligible: claude[metric].eligible },
    };
    return { start: row.first, end: row.last + days * 86400000, value };
  }
  const groups = observationGroups(
    rows.map((row) => ({ titles: row.related, observation: observe(row) })),
  ).map((values) => values.reduce(add));
  const matched = differences.length;
  return {
    matched,
    excluded,
    pending,
    wins: differences.filter((d) => d > 0).length,
    ties: differences.filter((d) => d === 0).length,
    losses: differences.filter((d) => d < 0).length,
    ...summarize(groups, scale),
  };
}

export function paired(rows: Pair[]) {
  return { starts14: score(rows, "starts14"), continuation30: score(rows, "continuation30") };
}
