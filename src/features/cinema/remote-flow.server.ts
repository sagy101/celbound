import { rankPreparation } from "../../domain/playback/selection";
import { recordSelection, selectionPeriod } from "../research/cinema-selection.server";
import { RealDebridError, check } from "../../integrations/real-debrid/transport";
import type { RealDebrid, TransferState } from "../../integrations/real-debrid/client";
import type { PlaybackTarget, VideoCandidate } from "../../lib/cinema";
import { currentChoice, search } from "./flow.server";
import { bindChoice, signedChoice } from "./launch.server";
import { connectRemote, getRemote } from "./remote-session.server";
import type { Choice } from "./requests";

// Keep only the latest verified menu for this tab. The browser cannot supply
// filenames, download IDs or URLs, or retry a write with the same selection.
interface Offer {
  candidate: VideoCandidate;
  action: "ready" | "preparable";
  state?: TransferState;
  pick?: () => void;
}
const menus = new WeakMap<RealDebrid, Map<string, Offer>>();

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
    const menu = new Map<string, Offer>();
    const period = selectionPeriod();
    menus.set(client, menu);
    const operation = AbortSignal.any([client.signal, signal]);
    const lookup = await search(owner, target, operation);
    if (lookup.status !== "matches") return lookup;
    check(operation);
    const candidates = lookup.files.map((f) => f.candidate);
    const excluded = new Set<string>();
    const ready = await client.readyChoices(candidates, operation, excluded);
    check(operation);
    if (menus.get(client) !== menu) throw new RealDebridError("cancelled");
    const preparable = !ready.length;
    const options = preparable
      ? rankPreparation(
          candidates.filter((file) => !excluded.has(file.hash)),
          Date.now(),
        ).slice(0, 3)
      : ready;
    const action = preparable ? "preparable" : "ready";
    const files = options.map((candidate) => {
      const source = lookup.files.find(
        ({ candidate: file }) =>
          file.hash === candidate.hash &&
          file.fileIndex === candidate.fileIndex &&
          file.filename === candidate.filename &&
          (file.bytes === null || file.bytes === candidate.bytes),
      );
      if (!source || (!preparable && !candidate.bytes)) throw new RealDebridError("unsafe");
      return {
        candidate,
        ...(preparable ? { preparable: true as const } : {}),
        choice: bindChoice(owner, source.choice.target, candidate, source.choice.issued),
      };
    });
    const report = (picked: number | null) => {
      recordSelection(period, target, options, action, picked);
    };
    report(null);
    files.forEach((file, index) =>
      menu.set(file.choice.proof, {
        candidate: file.candidate,
        action,
        pick: () => {
          report(index + 1);
        },
      }),
    );
    return { ...lookup, files };
  });
}

// Consume the entire menu before the first write. Only a successful step
// restores the selected offer. Provider transfer state never leaves the server.
function takeOffer(owner: string, choice: Choice, signal: AbortSignal, action: Offer["action"]) {
  const client = getRemote(owner);
  const menu = menus.get(client);
  const offer = menu?.get(choice.proof);
  if (
    !menu ||
    offer?.action !== action ||
    !signedChoice(owner, choice) ||
    !currentChoice(owner, choice)
  )
    throw new RealDebridError("unsafe");
  check(signal);
  menu.clear();
  offer.pick?.();
  return { client, menu, offer };
}

export function remotePrepare(owner: string, choice: Choice, signal: AbortSignal) {
  return outcome(async () => {
    const { client, menu, offer } = takeOffer(owner, choice, signal, "preparable");
    if (!client.prepareStep) throw new RealDebridError("unsupported");
    const step = await client.prepareStep(offer.candidate, signal, offer.state);
    check(signal);
    if (menus.get(client) !== menu) throw new RealDebridError("cancelled");
    const candidate = step.ready ? step.candidate : offer.candidate;
    menu.set(
      choice.proof,
      step.ready
        ? { candidate, action: "ready" }
        : { candidate, action: "preparable", state: step.state },
    );
    return { ready: step.ready, progress: step.ready ? 100 : step.progress };
  });
}

export function remoteDeliver(owner: string, choice: Choice, signal: AbortSignal) {
  return outcome(async () => {
    const { client, offer } = takeOffer(owner, choice, signal, "ready");
    return client.deliver(offer.candidate, signal);
  });
}
