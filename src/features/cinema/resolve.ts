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
    // The sheet asks for one kind of permission for the entire menu.
    const files: PickedFile[] = [];
    for (const file of lookup.files) {
      const transfer = "preparable" in file;
      if (transfer && file.preparable !== true) return "failed";
      const action = transfer ? "preparable" : "ready";
      if (files.length && files[0]?.action !== action) return "failed";
      files.push({ candidate: file.candidate, choice: file.choice, action });
    }
    return { title: lookup.title, files };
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

function requestMedia(
  client: Device["client"],
  file: PickedFile,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  if ("issue" in client)
    return file.action === "preparable"
      ? client.prepareAndIssue(file.choice, signal, progress)
      : client.issue(file.choice, signal);
  return file.action === "ready"
    ? client.deliver(file.candidate, signal)
    : client.prepare(file.candidate, signal, true, progress);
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
    const media = await requestMedia(client, file, screen.signal, progress);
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
