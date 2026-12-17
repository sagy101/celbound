import type { VideoCandidate } from "../../lib/cinema";

interface Choice {
  candidate: VideoCandidate;
  ready: boolean;
}

// One indexed file can occur across several sources. A contradiction about
// identity disqualifies the entire file. Conflicting peer data is just unusable.
export function distinctFiles(rows: Choice[]) {
  const groups = new Map<string, Choice[]>();
  for (const row of rows) {
    const id = row.candidate.hash + ":" + String(row.candidate.fileIndex);
    const group = groups.get(id) ?? [];
    group.push(row);
    groups.set(id, group);
  }
  const choices: Choice[] = [];
  for (const group of groups.values()) {
    const [first] = group;
    if (!first) continue;
    const candidate = { ...first.candidate };
    const sizes = new Set(group.map((item) => item.candidate.bytes));
    sizes.delete(null);
    if (sizes.size > 1 || group.some((item) => item.candidate.filename !== candidate.filename))
      continue;
    candidate.bytes = sizes.values().next().value ?? null;
    if (
      group.some(
        (item) =>
          item.candidate.seeders !== candidate.seeders ||
          item.candidate.observedAt !== candidate.observedAt,
      )
    ) {
      candidate.seeders = null;
      candidate.observedAt = null;
    }
    choices.push({ candidate, ready: group.some((item) => item.ready) });
  }
  return choices;
}

function health({ seeders, observedAt }: VideoCandidate, now: number) {
  if (
    seeders !== null &&
    Number.isSafeInteger(seeders) &&
    seeders >= 0 &&
    observedAt !== null &&
    observedAt <= now &&
    now - observedAt <= 15 * 60_000
  )
    return seeders;
  return -1;
}

function resolution(file: VideoCandidate) {
  const tag = /\b(480|720|1080|2160)p\b/i.exec(file.filename);
  return Number(tag?.[1] ?? 0);
}

// Only rank authorized files compatible with this device and track choice.
// The preparation threshold is provisional. Neither branch starts a transfer.
export function rankCandidates(rows: Choice[], now: number, minimum: 1 | 5 | 10 = 5) {
  return distinctFiles(rows)
    .map(({ candidate, ready }) => ({
      candidate,
      ready,
      // Spend limited detail reads on MP4/WebM first. Preparation stays format-neutral.
      readyMkv: ready && /\.mkv$/iu.test(candidate.filename),
      seeds: health(candidate, now),
    }))
    .filter(({ ready, seeds }) => ready || seeds >= minimum)
    .sort(
      (a, b) =>
        Number(b.ready) - Number(a.ready) ||
        Number(a.readyMkv) - Number(b.readyMkv) ||
        b.seeds - a.seeds ||
        (a.candidate.bytes ?? Infinity) - (b.candidate.bytes ?? Infinity) ||
        resolution(b.candidate) - resolution(a.candidate) ||
        a.candidate.hash.localeCompare(b.candidate.hash) ||
        a.candidate.fileIndex - b.candidate.fileIndex,
    )
    .map(({ candidate }) => candidate);
}
