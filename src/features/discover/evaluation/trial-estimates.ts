interface Count {
  hits: number;
  eligible: number;
}

export interface Totals {
  sum: number;
  count: number;
  local: Count;
  claude: Count;
}

function zero(): Totals {
  return { sum: 0, count: 0, local: { hits: 0, eligible: 0 }, claude: { hits: 0, eligible: 0 } };
}
export function add(total: Totals, part: Totals) {
  total.sum += part.sum;
  total.count += part.count;
  total.local.hits += part.local.hits;
  total.local.eligible += part.local.eligible;
  total.claude.hits += part.claude.hits;
  total.claude.eligible += part.claude.eligible;
  return total;
}

// Both arms in every matched pair have a nonzero denominator.
function pooled({ claude, local }: Totals) {
  return (
    (claude.hits * local.eligible - local.hits * claude.eligible) /
    (claude.eligible * local.eligible)
  );
}

const seed = 20261214;
function interval(samples: number[]) {
  if (!samples.length) return null;
  samples.sort((a, b) => a - b);
  const low = samples[Math.ceil(0.025 * samples.length) - 1];
  const high = samples[Math.ceil(0.975 * samples.length) - 1];
  if (low === undefined || high === undefined) throw Error("Missing trial interval");
  return { low, high, seed, resamples: samples.length };
}

export function summarize(blocks: Totals[], scale: number) {
  const groups = blocks.length;
  const observed = blocks.reduce(add, zero());
  const editions: number[] = [],
    titles: number[] = [];
  let state = seed;
  // Use the very same draw for both estimates. Rebuild the denominators on every draw.
  if (groups >= 2) {
    for (let n = 0; n < 2000; n++) {
      const sample = zero();
      for (let i = 0; i < groups; i++) {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        const selected = blocks[Math.floor((state / 2 ** 32) * groups)];
        if (!selected) throw Error("Missing resampled edition group");
        add(sample, selected);
      }
      editions.push(sample.sum / (scale * sample.count));
      titles.push(pooled(sample));
    }
  }
  const difference = groups ? observed.sum / (scale * observed.count) : null;
  const byTitle = groups ? pooled(observed) : null;
  return {
    groups,
    difference,
    interval: interval(editions),
    pooled: {
      local: observed.local,
      claude: observed.claude,
      difference: byTitle,
      directionConflict: difference === null || byTitle === null ? null : difference * byTitle < 0,
      interval: interval(titles),
    },
  };
}
