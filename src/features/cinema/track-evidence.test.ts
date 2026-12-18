import { expect, it } from "vitest";
import { rememberTracks, trackStatus } from "./track-evidence";

const target = {
  showId: 1,
  episodeId: 2,
  season: 1,
  episode: 2,
  addedAt: "2026-01-01",
  intent: "queue" as const,
};
const file = {
  hash: "a".repeat(40),
  fileIndex: 3,
  bytes: 56,
  filename: "episode.mp4",
  seeders: null,
  observedAt: null,
};
const prefs = { audio: "ja", subtitles: "en" };
const known = { audio: ["ja"], subtitles: ["he"] };

it("matches each requested language independently and only reports explicit loss", () => {
  expect(trackStatus(undefined, "audio", prefs)).toBe("unverified");
  expect(trackStatus(known, "audio", prefs)).toBe("verified");
  expect(trackStatus(known, "subtitles", prefs)).toBe("unverified");
  expect(trackStatus(known, "subtitles", { ...prefs, subtitles: "he" })).toBe("verified");
  const changed = { ...known, lost: { subtitles: ["en"] } };
  expect(trackStatus(changed, "subtitles", prefs)).toBe("unavailable");
  expect(trackStatus(changed, "subtitles", { ...prefs, subtitles: "ja" })).toBe("unverified");
  expect(trackStatus(changed, "subtitles", { ...prefs, subtitles: "off" })).toBe("off");
  expect(trackStatus(known, "audio", { ...prefs, audio: "original" })).toBe("unverified");
});

it("keeps observations on this connection and exact episode and cut regardless of release order", () => {
  const controller = new AbortController();
  const tracks = rememberTracks(controller.signal);
  tracks.record(target, file, known);
  expect(tracks.read({ ...target, intent: "episode" }, file)).toEqual(known);
  for (const change of [{ hash: "b".repeat(40) }, { fileIndex: 1 }, { bytes: 55 }, { bytes: null }])
    expect(tracks.read(target, { ...file, ...change })).toBeUndefined();
  for (const change of [
    { showId: 2 },
    { episodeId: 3 },
    { addedAt: "2026-01-02" },
    { season: 2 },
    { episode: 4 },
  ])
    expect(tracks.read({ ...target, ...change }, file)).toBeUndefined();
  expect(rememberTracks(new AbortController().signal).read(target, file)).toBeUndefined();
  controller.abort();
  tracks.record(target, file, known);
  expect(tracks.read(target, file)).toBeUndefined();
});

it("keeps only the most recent 24 confirmed file observations", () => {
  const tracks = rememberTracks(new AbortController().signal);
  tracks.record(target, { ...file, bytes: null }, known);
  expect(tracks.read(target, { ...file, bytes: null })).toBeUndefined();
  for (let fileIndex = 0; fileIndex < 24; fileIndex++)
    tracks.record(target, { ...file, fileIndex }, known);
  tracks.record(target, { ...file, fileIndex: 0 }, known);
  tracks.record(target, { ...file, fileIndex: 24 }, known);
  expect(tracks.read(target, { ...file, fileIndex: 1 })).toBeUndefined();
  expect(tracks.read(target, { ...file, fileIndex: 0 })).toEqual(known);
  expect(tracks.read(target, { ...file, fileIndex: 24 })).toEqual(known);
});
