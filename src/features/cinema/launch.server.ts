import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { LaunchTarget, VideoCandidate } from "../../lib/cinema";
import type { Choice } from "./requests";

export function ownerKey(cookies: string, secret: string) {
  const cookie = cookies.split(/;\s*/).find((c) => c.startsWith("__Host-tracktv="));
  if (!cookie) throw Error("Sign in required");
  return createHmac("sha256", secret)
    .update("cinema/" + cookie)
    .digest("hex");
}

type IndexedFile = Pick<VideoCandidate, "hash" | "fileIndex" | "bytes">;
export function bindChoice(
  owner: string,
  target: LaunchTarget,
  file: IndexedFile,
  issued = Date.now(),
): Choice {
  const { hash, fileIndex, bytes } = file;
  const { showId, episodeId, season, episode, addedAt, intent, changedAt, undoRevision } = target;
  const data = [
    issued,
    showId,
    episodeId,
    season,
    episode,
    addedAt,
    intent,
    changedAt,
    undoRevision,
    hash,
    fileIndex,
    bytes,
  ];
  const proof = createHmac("sha256", owner).update(JSON.stringify(data)).digest("hex");
  return { issued, target, hash, fileIndex, bytes, proof };
}

// Never use a client-provided episode or cut without checking the original selection.
export function signedChoice(owner: string, choice: Choice, now = Date.now()) {
  const { issued, target } = choice;
  if (now < issued || now - issued >= 600000) return false;
  const expected = Buffer.from(bindChoice(owner, target, choice, issued).proof);
  const actual = Buffer.from(choice.proof);
  return actual.length === expected.length && timingSafeEqual(expected, actual);
}
export function confirmChoice(owner: string, choice: Choice, bytes: number, now = Date.now()) {
  const { target, hash, fileIndex } = choice;
  if (
    !signedChoice(owner, choice, now) ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0 ||
    (choice.bytes !== null && choice.bytes !== bytes)
  )
    return null;
  return {
    target,
    cut: createHash("sha256").update([hash, fileIndex, bytes].join(":")).digest("hex"),
  };
}
