import { expect, it, vi } from "vitest";
import { selectionPeriod } from "./cinema-selection.server";
import { researchEvent } from "./events";

const first = { rank: 1, reportedSeeders: null, resolution: "other", container: "mkv" };
const second = { rank: 2, reportedSeeders: 9, resolution: "1080p", container: "mp4" };
const offer = {
  kind: "cinema-selection",
  tmdbId: 1,
  episodeId: 2,
  season: 1,
  episode: 2,
  intent: "episode",
  action: "ready",
  picked: null,
  ready: 2,
  cached: null,
  choices: [first, second],
};
const event = {
  id: crypto.randomUUID(),
  interval: crypto.randomUUID(),
  version: 1,
  at: 42,
  scope: "cinema",
  payload: offer,
};

it("accepts offers, empty results and ranks in menu order under cinema consent only", () => {
  for (const payload of [
    offer,
    { ...offer, choices: [], ready: 0 },
    { ...offer, picked: 1 },
    { ...offer, action: "preparable", ready: 0, picked: 2, intent: "queue" },
    { ...offer, ready: 3, choices: [first, second, { ...second, rank: 3, reportedSeeders: 0 }] },
  ]) {
    expect(researchEvent.parse({ ...event, payload })).toEqual({ ...event, payload });
  }
  for (const scope of ["archive", "library", "providers", "interactions", "seasonal"])
    expect(researchEvent.safeParse({ ...event, scope }).success).toBe(false);
});

it.each([
  { action: "preparable" },
  { action: "poll" },
  { ready: 0 },
  { ready: 1 },
  { cached: 0 },
  { picked: 0 },
  { picked: 1.5 },
  { picked: 3 },
  { choices: [], picked: 1, ready: 0 },
  { choices: [first, first] },
  { choices: [second, first] },
  { choices: [first, second, { ...first, rank: 3 }, { ...second, rank: 4 }], ready: 4 },
  { choices: [first, { ...second, reportedSeeders: -1 }] },
  { choices: [first, { ...second, reportedSeeders: 9.5 }] },
  { choices: [first, { ...second, reportedSeeders: Number.MAX_SAFE_INTEGER + 1 }] },
  { choices: [first, { ...second, container: "private" }] },
  { choices: [first, { ...second, resolution: "unlisted" }] },
  { choices: [first, { ...second, filename: "private.mkv" }] },
  { hash: "private" },
])("rejects inconsistent or identifying selection payload %#", (changes) => {
  expect(researchEvent.safeParse({ ...event, payload: { ...offer, ...changes } }).success).toBe(
    false,
  );
});

it("allows a lookup without research when no database is configured", () => {
  vi.stubEnv("DATA_DIR", "");
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    expect(selectionPeriod()).toBeNull();
    expect(log).toHaveBeenCalledWith("Recommendation research unavailable. Check private storage.");
  } finally {
    log.mockRestore();
    vi.unstubAllEnvs();
  }
});
