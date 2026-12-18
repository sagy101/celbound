import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { shows, episodes, kv, playbackSessions, watchStates } from "../../db/schema";
import type {
  PlaybackTarget,
  LaunchTarget,
  PlaybackCheckpoint,
  EvidenceMode,
  Completion,
} from "../../lib/cinema";
import { cinemaQueue as target } from "../../tests/cinema-fixture";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { changeEpisode } from "../show/tracking";
import { undoWatchChange } from "../show/watch-undo";
import { readUndoRevision } from "../show/undo-revision";
import {
  beginPlayback,
  checkpoint,
  endPlayback,
  erasePlayback,
  listPositions,
} from "./checkpoint.server";

setupSuiteDatabase("cinema-checkpoint-");
const cut = "a".repeat(64);
const otherCut = "b".repeat(64);
const owner = "signed-in";
const position = { position: 93, duration: 100 };
const observe = vi.fn();
function validate(input: PlaybackTarget): LaunchTarget | null {
  const db = getDatabase();
  const mark = db.select().from(watchStates).get();
  if (!db.select().from(shows).get() || (input.intent === "queue" && mark?.watched)) return null;
  return {
    ...input,
    changedAt: mark?.changedAt ?? null,
    undoRevision: readUndoRevision(input.showId),
  };
}
function write(input: LaunchTarget, completion: Completion) {
  expect(completion).toMatch(/measured|estimated/);
  return changeEpisode(input.episodeId, true, input.showId);
}
function begin(edition = cut, mode: EvidenceMode = "ranges", current: LaunchTarget = target) {
  const started = beginPlayback(current, edition, owner, mode, validate, () => "consent");
  if (!started) throw new Error("Playback rejected");
  return started;
}
function sample(session: string, changes: Partial<PlaybackCheckpoint> = {}): PlaybackCheckpoint {
  return { session, sequence: 1, event: "checkpoint", ...position, ...changes };
}
function save(input: PlaybackCheckpoint) {
  return checkpoint(owner, input, validate, write, observe);
}
beforeEach(() => {
  const db = getDatabase();
  db.insert(shows)
    .values({
      tmdbId: target.showId,
      name: "Series",
      originalName: "Series",
      overview: "",
      tmdbStatus: "Ended",
      genres: [],
      networks: [],
      addedAt: target.addedAt,
      refreshedAt: target.addedAt,
      lastActivityAt: target.addedAt,
    })
    .run();
  db.insert(episodes)
    .values({
      tmdbId: target.episodeId,
      showId: target.showId,
      seasonNumber: 1,
      episodeNumber: 1,
      airDate: "2020-01-01",
      name: "Pilot",
    })
    .run();
});
afterEach(() => {
  vi.useRealTimers();
  observe.mockReset();
  getDatabase().delete(shows).run();
  getDatabase().delete(kv).run();
});
it("binds position and coverage to matching cuts, superseding the earlier player across devices", () => {
  const first = begin();
  expect(first.progress).toBeNull();
  expect(save(sample(first.session, { intervals: [[0, 60]] }))?.progress).toEqual(position);
  const second = begin(otherCut);
  expect(second.progress).toBeNull();
  expect(save(sample(first.session, { sequence: 2 }))).not.toBeNull();
  expect(
    save(sample(second.session, { position: 35, intervals: [[60, 85]] }))?.completion,
  ).toBeNull();
  expect(listPositions()).toEqual([
    { episodeId: target.episodeId, addedAt: target.addedAt, ...position, position: 35 },
  ]);
  expect(save(sample(first.session, { sequence: 3 }))).toBeNull();
  const resumed = begin();
  expect(resumed.progress).toEqual(position);
  expect(save(sample(resumed.session, { duration: 99 }))).toBeNull();
  const final = sample(resumed.session, { intervals: [[60, 85]] });
  expect(save(final)).toMatchObject({
    completion: "measured",
    receipt: { milestone: "completed" },
  });
  expect(listPositions()).toEqual([]);
});
it("replays a lost acknowledgement once per exact payload, then rejects late writes after Undo", () => {
  const { session } = begin();
  const earned = sample(session, { intervals: [[0, 85]] });
  const result = save(earned);
  expect(save(earned)).toEqual(result);
  expect(save({ ...earned, position: 10 })).toBeNull();
  expect(observe).toHaveBeenCalledTimes(1);
  expect(observe).toHaveBeenCalledWith(target, earned, "measured", "consent");
  const token = result?.receipt?.undoToken;
  if (!token) throw new Error("Expected receipt");
  expect(undoWatchChange(token).restored).toBe(1);
  expect(save(earned)).toBeNull();
  expect(save({ ...earned, sequence: 2 })).toBeNull();
  expect(beginPlayback(target, cut, owner, "ranges", validate)).toBeNull();
  const fresh = begin(cut, "ranges", { ...target, undoRevision: readUndoRevision(target.showId) });
  expect(fresh.progress).toBeNull();
  expect(save(sample(fresh.session, { intervals: [[85, 100]] }))?.completion).toBeNull();
  expect(save(sample(fresh.session, { sequence: 2, intervals: [[0, 70]] }))?.completion).toBe(
    "measured",
  );
});
it("allows later observations after completion but no second mark or events after end", () => {
  const { session } = begin(cut, "position");
  expect(save(sample(session, { event: "seek" }))?.completion).toBeNull();
  expect(save(sample(session, { event: "pause", sequence: 3 }))?.completion).toBe("estimated");
  expect(save(sample(session, { event: "pause", sequence: 2 }))).toBeNull();
  const final = sample(session, { event: "end", sequence: 4 });
  expect(save(final)).toMatchObject({ completion: null, receipt: null, consumed: true });
  expect(save(final)).toMatchObject({ completion: null, receipt: null, consumed: true });
  expect(save({ ...final, sequence: 5 })).toBeNull();
  expect(observe).toHaveBeenCalledTimes(3);
});
it("rejects unbound, expired, edited, disconnected or removed sessions without affecting history", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const first = sample(begin().session);
  expect(checkpoint("other", first, validate, write, observe)).toBeNull();
  vi.advanceTimersByTime(12 * 3600000);
  expect(save(first)).toBeNull();
  const second = sample(begin().session);
  endPlayback(owner);
  expect(save(second)).toBeNull();
  const third = sample(begin().session);
  changeEpisode(target.episodeId, true);
  expect(save(third)).toBeNull();
  const explicit = validate({ ...target, intent: "episode" });
  if (!explicit) throw new Error("Expected replay");
  const replay = sample(begin(cut, "ranges", explicit).session, { intervals: [[0, 100]] });
  expect(save(replay)).toMatchObject({ completion: null, receipt: null });
  erasePlayback();
  expect(save(replay)).toBeNull();
  expect(getDatabase().select().from(watchStates).get()?.watched).toBe(true);
  const last = sample(begin(cut, "ranges", explicit).session);
  expect(save(last)?.progress).toEqual(position);
  getDatabase().delete(shows).run();
  expect(listPositions()).toEqual([]);
  expect(save(last)).toBeNull();
});
it("rolls back the watch, position, deduplication and receipt together on interruption", () => {
  const earned = sample(begin().session, { intervals: [[0, 85]] });
  observe.mockImplementationOnce(() => {
    throw new Error("interrupted");
  });
  expect(() => save(earned)).toThrow("interrupted");
  expect(getDatabase().select().from(watchStates).all()).toEqual([]);
  expect(listPositions()).toEqual([]);
  expect(save(earned)?.completion).toBe("measured");
});
it("rejects malformed evidence without consuming a sequence or changing saved position", () => {
  const { session } = begin();
  const invalid: Partial<PlaybackCheckpoint>[] = [
    { duration: 0 },
    { duration: Infinity },
    { duration: 86401 },
    { position: -1 },
    { position: 101 },
    { position: NaN },
    { sequence: 0 },
    { intervals: [[0, 101]] },
    { intervals: [[1, 0]] },
    { intervals: [[NaN, 1]] },
    { intervals: Array.from({ length: 257 }, () => [0, 1]) },
  ];
  for (const change of invalid) expect(save(sample(session, change))).toBeNull();
  expect(listPositions()).toEqual([]);
  expect(save(sample(session, { event: "stop" }))?.completion).toBeNull();
  erasePlayback();
  expect(listPositions()).toEqual([]);
});

it("consumes a rewatch even when the watch writer has no new receipt", () => {
  changeEpisode(target.episodeId, true);
  const explicit = validate({ ...target, intent: "episode" });
  if (!explicit) throw new Error("Expected replay");
  const { session } = begin(cut, "ranges", explicit);
  const mark = vi.fn(write);
  const input = sample(session, { intervals: [[0, 95]] });
  expect(checkpoint(owner, input, validate, mark)?.completion).toBeNull();
  expect(checkpoint(owner, sample(session, { sequence: 2 }), validate, mark)?.receipt).toBeNull();
  expect(listPositions()).toEqual([]);
  expect(checkpoint(owner, { ...input, sequence: 3 }, validate, mark)?.receipt).toBeNull();
  expect(mark).toHaveBeenCalledTimes(1);
});

it("keeps the current writer on abandoned, wrong-owner, invalid or interrupted first saves", () => {
  const active = begin();
  expect(getDatabase().select().from(playbackSessions).all()).toEqual([]);
  expect(save(sample(active.session, { event: "start" }))).not.toBeNull();
  const abandoned = begin();
  expect(abandoned.progress).toEqual(position);
  const next = sample(begin().session);
  expect(checkpoint("different", next, validate, write, observe)).toBeNull();
  expect(save({ ...next, duration: 99 })).toBeNull();
  expect(save({ ...next, position: -1 })).toBeNull();
  expect(observe).toHaveBeenCalledTimes(1);
  expect(save(sample(active.session, { sequence: 2, position: 94 }))?.progress.position).toBe(94);
  observe.mockImplementationOnce(() => {
    throw Error("interrupted");
  });
  expect(() => save(next)).toThrow("interrupted");
  expect(listPositions()[0]?.position).toBe(94);
  expect(save(sample(active.session, { sequence: 3 }))).not.toBeNull();
  expect(save(next)).not.toBeNull();
  expect(save(sample(active.session, { sequence: 4 }))).toBeNull();
  expect(save(sample(abandoned.session))).toBeNull();
});

it.each([true, false])(
  "keeps the newest confirmed opening when pending saves arrive in launch order %s",
  (ordered) => {
    const first = sample(begin().session);
    const second = sample(begin().session);
    if (ordered) expect(save(first)).not.toBeNull();
    expect(save(second)).not.toBeNull();
    expect(save(first)).toBeNull();
    expect(save({ ...first, sequence: 2 })).toBeNull();
    expect(save({ ...second, sequence: 2 })).not.toBeNull();
  },
);

it("rejects a pending launch when the writer changed outside this process", () => {
  const active = begin();
  expect(save(sample(active.session))).not.toBeNull();
  const delayed = sample(begin().session);
  const successor = crypto.randomUUID();
  getDatabase().update(playbackSessions).set({ session: successor }).run();
  expect(save(delayed)).toBeNull();
  expect(save(sample(successor, { sequence: 2 }))).not.toBeNull();
});

it("clears unconfirmed launches when positions are erased", () => {
  const pending = sample(begin().session);
  erasePlayback();
  expect(save(pending)).toBeNull();
  expect(listPositions()).toEqual([]);
  expect(observe).not.toHaveBeenCalled();
});

it.each([11 * 60_000, 12 * 3_600_000 - 1])(
  "allows a delayed first play after %i ms without extending the original session",
  (delay) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const first = sample(begin().session, { event: "start" });
    vi.advanceTimersByTime(delay);
    // Opening another cut must not prune a player still waiting at its language prompt.
    if (delay > 11 * 60_000) begin(otherCut);
    expect(listPositions()).toEqual([]);
    expect(observe).not.toHaveBeenCalled();
    expect(save(first)?.progress).toEqual(position);
    vi.advanceTimersByTime(12 * 3_600_000 - delay);
    expect(save({ ...first, sequence: 2, event: "pause" })).toBeNull();
    expect(observe).toHaveBeenCalledTimes(1);
  },
);

it("bounds abandoned openings without evicting an active writer", () => {
  const active = sample(begin().session);
  expect(save(active)).not.toBeNull();
  const oldest = sample(begin().session);
  const next = begin();
  for (let i = 1; i < 128; i++) begin();
  expect(save(oldest)).toBeNull();
  expect(save({ ...active, sequence: 2 })).not.toBeNull();
  expect(save(sample(next.session))).not.toBeNull();
});
