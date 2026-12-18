import type { VideoCandidate } from "../../lib/cinema";

interface Choice {
  candidate: VideoCandidate;
  ready: boolean;
}

// Check the entire hint set before filtering by episode. Another file index
// in this transfer may be a sibling video, even if that hint fails identity.
function conflictingReports(rows: Choice[]) {
  const seen = new Map<string, VideoCandidate>();
  const conflicts = new Set<string>();
  for (const { candidate } of rows) {
    const prior = seen.get(candidate.hash);
    if (
      prior &&
      (prior.fileIndex !== candidate.fileIndex ||
        prior.reportedSeeders !== candidate.reportedSeeders)
    )
      conflicts.add(candidate.hash);
    seen.set(candidate.hash, candidate);
  }
  return conflicts;
}

// One indexed file can occur across several sources. A contradiction about
// identity disqualifies the entire file. Conflicting peer data is just unusable.
export function distinctFiles(rows: Choice[], scope: "all" | "preparation" = "all") {
  const conflicts = conflictingReports(rows);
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
    if (conflicts.has(candidate.hash)) {
      if (scope === "preparation") continue;
      delete candidate.reportedSeeders;
    }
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
      delete candidate.reportedSeeders;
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
  return ranked(distinctFiles(rows), minimum, (candidate) => health(candidate, now));
}

export function rankPreparation(
  candidates: readonly VideoCandidate[],
  now: number,
): VideoCandidate[] {
  const rows = candidates.map((candidate) => ({ candidate, ready: false }));
  return ranked(distinctFiles(rows, "preparation"), 5, (candidate) => {
    if (candidate.seeders !== null || candidate.observedAt !== null) return health(candidate, now);
    const count = candidate.reportedSeeders;
    return count !== undefined && Number.isSafeInteger(count) ? count : -1;
  });
}

function ranked(rows: Choice[], minimum: number, score: (candidate: VideoCandidate) => number) {
  return rows
    .map(({ candidate, ready }) => ({
      candidate,
      ready,
      // Spend limited detail reads on MP4/WebM first. Preparation stays format-neutral.
      readyMkv: ready && /\.mkv$/iu.test(candidate.filename),
      seeds: score(candidate),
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
