import { createHash, randomUUID } from "node:crypto";
import { and, eq, lte, or } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { playbackProgress, playbackSessions as sessions } from "../../db/schema";
import { coverage } from "../../domain/playback/coverage";
import type {
  Completion,
  EvidenceMode,
  LaunchTarget,
  PlaybackCheckpoint,
  PlaybackPosition,
  PlaybackTarget,
} from "../../lib/cinema";
import type { EpisodeReceipt } from "../show/tracking";
import { checkpointSchema } from "./checkpoint-contract";
import { cancelOpenings, confirmed, eraseOpenings, pendingSession, stage } from "./pending.server";
import { readCut, saveCut } from "./checkpoint-progress.server";

export { listPositions } from "./checkpoint-progress.server";
type Session = typeof sessions.$inferSelect;
type Validate = (target: PlaybackTarget) => LaunchTarget | null;
type Mark = (target: LaunchTarget, completion: Completion) => EpisodeReceipt;
type Observe = (
  target: LaunchTarget,
  input: PlaybackCheckpoint,
  completion: Completion | null,
  interval: string | null,
) => void;
interface Acknowledgement {
  consumed: boolean;
  progress: PlaybackPosition;
  completion: Completion | null;
  receipt: EpisodeReceipt | null;
}
function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
function current(target: LaunchTarget, validate: Validate, markedAt: string | null = null) {
  // Only the mark made in this transaction may advance our queue. Continue to
  // validate the exact episode and Undo revision after that gap has closed.
  const actual = validate(markedAt ? { ...target, intent: "episode" } : target);
  return (
    actual?.changedAt === (markedAt ?? target.changedAt) &&
    actual.undoRevision === target.undoRevision
  );
}

export function beginPlayback(
  target: LaunchTarget,
  cut: string,
  owner: string,
  mode: EvidenceMode,
  validate: Validate,
  consent: () => string | null = () => null,
) {
  if (!owner || !/^[a-f0-9]{64}$/.test(cut)) return null;
  return getDatabase().transaction(
    () => {
      if (!current(target, validate)) return null;
      const { episodeId } = target;
      const session = randomUUID();
      const saved = readCut(target, cut);
      stage(
        {
          episodeId,
          session,
          owner: digest(owner),
          target: { ...target },
          cut,
          mode,
          consent: consent(),
          sequence: 0,
          closed: false,
          expiresAt: Date.now() + 12 * 3600000,
          digest: null,
          markedAt: null,
          completion: null,
          undoToken: null,
          milestone: null,
        },
        consent,
      );
      return {
        session,
        progress:
          saved && !saved.consumed ? { position: saved.position, duration: saved.duration } : null,
      };
    },
    { behavior: "immediate" },
  );
}

function replay(session: Session, progress: PlaybackPosition): Acknowledgement {
  const { completion, undoToken, milestone } = session;
  return {
    progress,
    consumed: session.markedAt !== null,
    completion,
    receipt: undoToken ? { undoToken, milestone } : null,
  };
}

function finish(session: Session, earned: Completion | null, mark: Mark, validate: Validate) {
  const { target, markedAt } = session;
  if (!earned || markedAt !== null) return { markedAt, receipt: null, completion: null };
  const result = mark(target, earned);
  const actual = validate({ ...target, intent: "episode" });
  if (!actual?.changedAt || actual.undoRevision !== target.undoRevision)
    throw new Error("Playback mark lost its revision.");
  // The writer returns an empty receipt on rewatch. Latch that outcome too.
  const receipt = result.undoToken ? result : null;
  return { markedAt: actual.changedAt, receipt, completion: receipt ? earned : null };
}

function remember(
  session: Session,
  input: PlaybackCheckpoint,
  fingerprint: string,
  outcome: ReturnType<typeof finish>,
) {
  const { sequence, event } = input;
  const { markedAt, completion, receipt } = outcome;
  const db = getDatabase();
  if (session.sequence === 0) {
    db.delete(sessions)
      .where(or(eq(sessions.episodeId, session.episodeId), lte(sessions.expiresAt, Date.now())))
      .run();
    db.insert(sessions).values(session).run();
  }
  db.update(sessions)
    .set({
      sequence,
      digest: fingerprint,
      closed: event === "stop" || event === "end",
      markedAt,
      completion,
      undoToken: receipt?.undoToken ?? null,
      milestone: receipt?.milestone ?? null,
    })
    .where(eq(sessions.session, session.session))
    .run();
}

function apply(
  session: Session,
  input: PlaybackCheckpoint,
  mark: Mark,
  validate: Validate,
  observe?: Observe,
): Acknowledgement | null {
  const { target, cut, mode, episodeId } = session;
  const { position, duration, sequence } = input;
  const progress = { position, duration };
  const fingerprint = digest(JSON.stringify(input));
  if (sequence === session.sequence)
    return fingerprint === session.digest ? replay(session, progress) : null;
  if (session.closed || sequence < session.sequence) return null;
  const saved = readCut(target, cut);
  if (saved && saved.duration !== duration) return null;
  const { addedAt, changedAt, undoRevision } = target;
  const prior =
    saved && !saved.consumed && saved.changedAt === changedAt && saved.undoRevision === undoRevision
      ? saved.intervals
      : [];
  const evidence = coverage(mode, prior, input);
  const outcome = finish(session, evidence.completion, mark, validate);
  saveCut({
    episodeId,
    addedAt,
    cut,
    position,
    duration,
    intervals: evidence.intervals,
    mode,
    changedAt,
    undoRevision,
    consumed: outcome.markedAt !== null,
  });
  remember(session, input, fingerprint, outcome);
  observe?.(target, input, outcome.completion, session.consent);
  return {
    progress,
    consumed: outcome.markedAt !== null,
    completion: outcome.completion,
    receipt: outcome.receipt,
  };
}

export function checkpoint(
  owner: string,
  input: PlaybackCheckpoint,
  validate: Validate,
  mark: Mark,
  observe?: Observe,
): Acknowledgement | null {
  const parsed = checkpointSchema.safeParse(input);
  if (!parsed.success) return null;
  const fingerprint = digest(owner);
  const result = getDatabase().transaction(
    (tx) => {
      const session =
        pendingSession(input.session, fingerprint) ??
        tx
          .select()
          .from(sessions)
          .where(and(eq(sessions.session, input.session), eq(sessions.owner, fingerprint)))
          .get();
      if (
        !session ||
        Date.now() >= session.expiresAt ||
        !current(session.target, validate, session.markedAt)
      )
        return null;
      return apply(session, parsed.data, mark, validate, observe);
    },
    { behavior: "immediate" },
  );
  if (result) confirmed(input.session);
  return result;
}

export function endPlayback(owner: string) {
  const fingerprint = digest(owner);
  const removed = getDatabase()
    .delete(sessions)
    .where(eq(sessions.owner, fingerprint))
    .returning({ session: sessions.session })
    .all();
  cancelOpenings(fingerprint, new Set(removed.map((row) => row.session)));
}

export function erasePlayback() {
  getDatabase().transaction(
    (tx) => {
      tx.delete(sessions).run();
      tx.delete(playbackProgress).run();
    },
    { behavior: "immediate" },
  );
  eraseOpenings();
}
