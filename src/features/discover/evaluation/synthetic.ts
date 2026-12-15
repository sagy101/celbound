import type { Frozen, Outcome, Snapshot } from "./snapshot";

// A deliberate signal on a relatively obscure title, plus a clear audience favourite.
export function sample(): Snapshot {
  const cutoff = Date.UTC(2026, 8, 1);
  return {
    caseId: 1,
    cutoff,
    library: [],
    dismissed: [],
    sequels: [],
    stale: [],
    events: [
      {
        key: "first",
        source: "manual",
        at: cutoff - 1000,
        features: { "Tag: Quiet": 1 },
        weight: 8,
      },
    ],
    candidates: Array.from({ length: 12 }, (_, i) => ({
      id: i + 1,
      tmdbId: 201 + i,
      genres: ["Genre " + String(i % 7)],
      features: { ["Tag: " + (i === 0 ? "Quiet" : String(i))]: 1 },
      quality: i === 11 ? 97 : 60 + i,
      popularity: i * 100,
      recommended: false,
    })),
  };
}
export function sampleOutcomes(frozen: Frozen) {
  return {
    sha256: frozen.sha256,
    outcomes: frozen.cases.map((s, i): Outcome => ({
      caseId: s.caseId,
      start: {
        id: 1,
        at: s.cutoff + 1,
        source: "manual",
        action: "episode",
        seasonNumber: 1,
        episodeNumber: 1,
        priorWatches: 0,
        undone: false,
      },
      followedThrough: s.cutoff + 14 * 86400000,
      draws: [{ order: (frozen.slots[i] ?? []).map((_, j) => j + 1) }],
    })),
  };
}

// Independent fictional editions. These calibrate the metrics, never model quality.
export function examples() {
  const first = sample();
  const sparse = { ...sample(), caseId: 2, candidates: first.candidates.slice(0, 3) };
  const missing = {
    ...sample(),
    caseId: 3,
    candidates: first.candidates.map((c) => (c.id === 3 ? { ...c, tmdbId: null } : c)),
  };
  const cold = { ...sample(), caseId: 4, events: [] };
  return [first, sparse, missing, cold].map((s, index) => {
    const offset = index * 15 * 86400000;
    return {
      ...s,
      cutoff: s.cutoff + offset,
      events: s.events.map((e) => ({ ...e, at: e.at + offset })),
    };
  });
}
export function examplesOutcomes(frozen: Frozen) {
  const data = sampleOutcomes(frozen);
  data.outcomes.forEach((row, i) => {
    if (row.start) row.start.id = i + 1;
    switch (row.caseId) {
      case 1:
        row.draws.push({ order: Array.from({ length: 12 }, (_, j) => 12 - j) });
        break;
      case 2:
        row.draws = [{ failure: "timeout" }];
        break;
      case 3:
        row.draws = [];
        break;
      case 4:
        row.draws = [];
        row.start = null;
        break;
    }
  });
  return data;
}
