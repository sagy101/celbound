import { RealDebridError, check } from "../../integrations/real-debrid/transport";
import type { RealDebrid } from "../../integrations/real-debrid/client";
import type { PlaybackTarget, VideoCandidate } from "../../lib/cinema";
import { currentChoice, search } from "./flow.server";
import { bindChoice, signedChoice } from "./launch.server";
import { connectRemote, getRemote } from "./remote-session.server";
import type { Choice } from "./requests";

// Keep only the latest verified menu for this tab. The browser cannot supply
// filenames, download IDs or URLs, or retry a write with the same selection.
const menus = new WeakMap<RealDebrid, Map<string, VideoCandidate>>();

async function outcome<T>(run: () => Promise<T>) {
  try {
    return { ok: true, value: await run() } as const;
  } catch (error) {
    return {
      ok: false,
      error: error instanceof RealDebridError ? error.code : "unavailable",
    } as const;
  }
}

export function remoteConnect(owner: string, signal: AbortSignal) {
  return outcome(async () => {
    await connectRemote(owner, signal);
    return true;
  });
}

export function remoteSearch(owner: string, target: PlaybackTarget, signal: AbortSignal) {
  return outcome(async () => {
    const client = getRemote(owner);
    const menu = new Map<string, VideoCandidate>();
    menus.set(client, menu);
    const operation = AbortSignal.any([client.signal, signal]);
    const lookup = await search(owner, target, operation);
    if (lookup.status !== "matches") return lookup;
    check(operation);
    const ready = await client.readyChoices(
      lookup.files.map((f) => f.candidate),
      operation,
    );
    check(operation);
    if (menus.get(client) !== menu) throw new RealDebridError("cancelled");
    const files = ready.map((candidate) => {
      const source = lookup.files.find(
        ({ candidate: file }) =>
          file.hash === candidate.hash &&
          file.fileIndex === candidate.fileIndex &&
          file.filename === candidate.filename &&
          (file.bytes === null || file.bytes === candidate.bytes),
      );
      if (!source || !candidate.bytes) throw new RealDebridError("unsafe");
      return {
        candidate,
        choice: bindChoice(owner, source.choice.target, candidate, source.choice.issued),
      };
    });
    for (const file of files) menu.set(file.choice.proof, file.candidate);
    return { ...lookup, files };
  });
}

export function remoteDeliver(owner: string, choice: Choice, signal: AbortSignal) {
  return outcome(async () => {
    const client = getRemote(owner);
    const candidate = menus.get(client)?.get(choice.proof);
    if (!candidate || !signedChoice(owner, choice) || !currentChoice(owner, choice))
      throw new RealDebridError("unsafe");
    check(signal);
    menus.delete(client);
    return client.deliver(candidate, signal);
  });
}
