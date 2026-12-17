import { openScreen } from "./player/media-screen";
import { RealDebridError } from "../../integrations/real-debrid/transport";
import type { Device } from "./connection";
import type { PlaybackTarget, VideoCandidate } from "../../lib/cinema";
import { rankCandidates } from "../../domain/playback/selection";
import { checkChoice, searchEpisode, startEpisode } from "./commands";
import type { Choice } from "./requests";

export interface PickedFile {
  candidate: VideoCandidate;
  choice: Choice;
  action: "ready" | "preparable";
}
export async function resolveEpisode(
  { client, headers }: Device,
  target: PlaybackTarget,
  signal: AbortSignal,
) {
  const lookup =
    "find" in client
      ? await client.find(target, signal)
      : await searchEpisode({ headers, data: target, signal });
  signal.throwIfAborted();
  if (lookup.status !== "matches") {
    if (lookup.status === "stale") return "stale";
    if (lookup.status === "unavailable" || lookup.status === "cancelled") return "failed";
    return "missing";
  }
  if ("find" in client) {
    if (!lookup.files.length) return "missing";
    return {
      title: lookup.title,
      files: lookup.files.map((file) => ({ ...file, action: "ready" as const })),
    };
  }
  const candidates = lookup.files.map((file) => file.candidate);
  const ready = await client.readyChoices(candidates, signal);
  signal.throwIfAborted();
  const options = ready.length
    ? ready
    : rankCandidates(
        candidates.map((candidate) => ({ candidate, ready: false })),
        Date.now(),
      ).slice(0, 1);
  if (!options.length) return "missing";
  const files: PickedFile[] = [];
  for (const candidate of options) {
    const file = lookup.files.find(
      ({ candidate: row }) => row.hash === candidate.hash && row.fileIndex === candidate.fileIndex,
    );
    if (!file) return "failed";
    files.push({ candidate, choice: file.choice, action: ready.length ? "ready" : "preparable" });
  }
  return { title: lookup.title, files };
}

export async function deliverEpisode(
  { client, headers }: Device,
  file: PickedFile,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  if (!(await checkChoice({ headers, signal, data: file.choice }))) return null;
  signal.throwIfAborted();
  const screen = await openScreen(signal);
  let issued = false;
  try {
    screen.check();
    const media =
      "issue" in client
        ? await client.issue(file.choice, screen.signal)
        : file.action === "ready"
          ? await client.deliver(file.candidate, screen.signal)
          : await client.prepare(file.candidate, screen.signal, true, progress);
    issued = true;
    screen.check();
    const launch = await startEpisode({
      headers,
      data: { choice: file.choice, bytes: media.bytes },
      signal: screen.signal,
    });
    screen.check();
    if (launch?.cut !== media.cut) throw new RealDebridError("reconcile");
    return { session: launch.session, progress: launch.progress, url: media.url, screen };
  } catch (error) {
    screen.remove();
    if (issued) throw new RealDebridError("reconcile");
    throw error;
  }
}
