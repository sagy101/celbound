import { expect, it } from "vitest";
import { researchEvent } from "./events";

const envelope = {
  version: 1,
  id: crypto.randomUUID(),
  at: 1,
  interval: crypto.randomUUID(),
  scope: "cinema",
};
const empty = {
  kind: "cinema-search",
  tmdbId: 1,
  episodeId: 2,
  season: 1,
  episode: 2,
  intent: "episode",
  outcome: "empty",
  total: 0,
  accepted: 0,
  candidates: [],
};
const hit = { rank: 1, container: "mkv", reason: "accepted", resolution: "1080p" };
const miss = { rank: 1, container: "other", reason: "unsupported", resolution: "other" };
const match = {
  ...empty,
  intent: "queue",
  outcome: "matches",
  total: 1,
  accepted: 1,
  candidates: [hit],
};
const rejected = { ...empty, total: 1, candidates: [miss] };
const sampled = {
  ...match,
  total: 500,
  accepted: 2,
  candidates: [
    hit,
    { ...miss, rank: 2 },
    { ...miss, rank: 4 },
    { ...hit, rank: 499 },
    { ...miss, rank: 500 },
  ],
};

it("retains bounded cinema searches, including sparse samples in provider order", () => {
  for (const payload of [
    match,
    rejected,
    sampled,
    { ...sampled, accepted: 497 },
    {
      ...sampled,
      accepted: 1,
      candidates: sampled.candidates.map(({ rank }) => ({ ...miss, rank })),
    },
  ]) {
    const event = { ...envelope, payload };
    expect(researchEvent.parse(event)).toEqual(event);
  }
});

it.each(["empty", "unmapped", "unavailable", "cancelled"])(
  "records %s without candidates or accepted releases",
  (outcome) => {
    expect(researchEvent.safeParse({ ...envelope, payload: { ...empty, outcome } }).success).toBe(
      true,
    );
    expect(researchEvent.safeParse({ ...envelope, payload: { ...match, outcome } }).success).toBe(
      false,
    );
    if (outcome !== "empty")
      expect(
        researchEvent.safeParse({ ...envelope, payload: { ...rejected, outcome } }).success,
      ).toBe(false);
  },
);

it.each(["library", "archive", "interactions", "providers", "seasonal"])(
  "never records a cinema search under %s consent",
  (scope) => {
    expect(researchEvent.safeParse({ ...envelope, scope, payload: match }).success).toBe(false);
  },
);

it.each([
  { ...empty, outcome: "matches" },
  { ...match, accepted: 2 },
  { ...sampled, accepted: 1 },
  { ...sampled, accepted: 498 },
  { ...sampled, accepted: 2.5 },
  { ...sampled, total: 501 },
  { ...sampled, candidates: sampled.candidates.slice(1) },
  { ...sampled, candidates: [hit, ...[2, 3, 4, 5, 6].map((rank) => ({ ...miss, rank }))] },
  { ...match, total: 2, candidates: [hit, { ...miss, rank: 1.5 }] },
  { ...match, total: 2 },
  { ...match, candidates: [{ ...hit, rank: 0 }] },
  { ...match, candidates: [{ ...hit, rank: 2 }] },
  { ...match, total: 2, candidates: [hit, miss] },
  { ...match, total: 2, candidates: [{ ...hit, rank: 2 }, miss] },
])("rejects inconsistent counts, sample length or ranks %#", (payload) => {
  expect(researchEvent.safeParse({ ...envelope, payload }).success).toBe(false);
});

it.each([
  { tmdbId: 0 },
  { episodeId: -1 },
  { season: 0 },
  { episode: 0 },
  { intent: "autoplay" },
  { outcome: "error" },
  { ticket: "private" },
  { candidates: [{ ...hit, filename: "private.mkv" }] },
  { candidates: [{ ...hit, reason: "provider error" }] },
  { candidates: [{ ...hit, resolution: "custom" }] },
  { candidates: [{ ...hit, container: "avi" }] },
])("rejects noncanonical fields and raw provider data %#", (changes) => {
  expect(researchEvent.safeParse({ ...envelope, payload: { ...match, ...changes } }).success).toBe(
    false,
  );
});
