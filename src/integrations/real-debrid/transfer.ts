import { z } from "zod";
import { rankCandidates, rankPreparation } from "../../domain/playback/selection";
import type { VideoCandidate } from "../../lib/cinema";
import {
  activeTransfer,
  checkedFile,
  confirmed,
  info,
  list,
  transfer,
  validated,
  waitForTransfer,
} from "./delivery";
import { check, RealDebridError, type Api } from "./transport";

interface Transfer {
  id: string;
  candidate: VideoCandidate;
  ownedUntil: number;
  target?: NonNullable<ReturnType<typeof checkedFile>>;
  selected?: boolean;
}

// Match the ten-minute Cinema confirmation window. Never evict a live proof to
// accommodate another write, since an abandoned selection may still need it.
const proofLifetime = 10 * 60_000;
const maxProofs = 32;
type Proofs = Map<string, Transfer>;

function sameFile(a: VideoCandidate, b: VideoCandidate) {
  return (
    a.hash === b.hash &&
    a.fileIndex === b.fileIndex &&
    a.filename === b.filename &&
    a.bytes === b.bytes
  );
}

function existingTransfer(
  candidate: VideoCandidate,
  existing: { id: string; status: string },
  prior?: Transfer,
): Transfer {
  const { id, status } = existing;
  if (prior && (prior.id !== id || !sameFile(prior.candidate, candidate)))
    throw new RealDebridError("conflict");
  if (
    !activeTransfer(status) &&
    status !== "downloaded" &&
    !(prior && status === "waiting_files_selection")
  )
    throw new RealDebridError("conflict");
  return prior ?? { id, candidate, ownedUntil: 0 };
}

async function begin(
  api: Api,
  signal: AbortSignal,
  candidate: VideoCandidate,
  proofs?: Proofs,
): Promise<Transfer> {
  const { hash } = candidate;
  const { data: before, total } = await list(api, signal);
  const ids = new Set(before.map((entry) => entry.id));
  if (total !== String(before.length) || before.length >= 5000 || ids.size !== before.length)
    throw new RealDebridError("conflict");
  if (proofs) {
    for (const [key, proof] of proofs) {
      if (proof.ownedUntil <= Date.now()) proofs.delete(key);
    }
  }
  const prior = proofs?.get(hash);
  const matches = before.filter((entry) => entry.hash === hash);
  const [existing] = matches;
  if (existing) {
    if (!proofs || matches.length !== 1) throw new RealDebridError("conflict");
    return existingTransfer(candidate, existing, prior);
  }
  if (prior || (proofs && proofs.size >= maxProofs)) throw new RealDebridError("conflict");
  if (proofs && !rankPreparation([candidate], Date.now()).length)
    throw new RealDebridError("unsafe");
  check(signal);
  const {
    data: { id },
  } = await api(
    signal,
    "torrents/addMagnet",
    transfer,
    { magnet: "magnet:?xt=urn:btih:" + hash },
    201,
  );
  if (ids.has(id)) throw new RealDebridError("conflict");
  const created = { id, candidate, ownedUntil: Date.now() + proofLifetime };
  proofs?.set(hash, created);
  return created;
}

async function poll(
  api: Api,
  signal: AbortSignal,
  current: Transfer,
  progress?: (percent: number) => void,
) {
  const { id, candidate, target: previous } = current;
  const data = await info(api, signal, id, candidate.hash);
  progress?.(data.progress);
  const waiting = data.status === "waiting_files_selection";
  const downloaded = data.status === "downloaded";
  if (!waiting && !downloaded && !activeTransfer(data.status))
    throw new RealDebridError("unavailable");
  if (waiting && current.ownedUntil <= Date.now()) throw new RealDebridError("conflict");
  if (waiting || downloaded || data.files.length) {
    const target = checkedFile(data, candidate);
    if (
      !target ||
      (previous &&
        (target.id !== previous.id ||
          target.bytes !== previous.bytes ||
          target.path !== previous.path))
    )
      throw new RealDebridError("unsafe");
    current.target = target;
    if (downloaded) return { progress: data.progress, choice: confirmed(data, candidate, target) };
    if (target.selected === 1) current.selected = true;
    if (waiting && !current.selected) {
      check(signal);
      await api(signal, "torrents/selectFiles/" + id, z.null(), { files: String(target.id) }, 204);
      current.selected = true;
    }
  }
  return { progress: data.progress, choice: null };
}

export async function prepare(
  api: Api,
  signal: AbortSignal,
  choice: VideoCandidate,
  authorized: boolean,
  progress?: (percent: number) => void,
) {
  const candidate = validated(choice);
  if (!authorized || !rankCandidates([{ candidate, ready: false }], Date.now()).length)
    throw new RealDebridError("unsafe");
  const current = await begin(api, signal, candidate);
  for (let attempt = 0; attempt < 40; attempt++) {
    if (attempt) await waitForTransfer(signal);
    const result = await poll(api, signal, current, progress);
    if (result.choice) return result.choice;
  }
  throw new RealDebridError("timeout");
}

// Hosted grants share one configured account. Lock before reading the inventory.
const creating = new Set<string>();
async function beginRemote(
  api: Api,
  signal: AbortSignal,
  candidate: VideoCandidate,
  proofs: Proofs,
) {
  const { hash } = candidate;
  if (creating.has(hash)) throw new RealDebridError("conflict");
  creating.add(hash);
  try {
    return await begin(api, signal, candidate, proofs);
  } finally {
    creating.delete(hash);
  }
}

// Only a handle returned by this client's last step can authorize a continuation.
// Never put account identifiers, filenames or restricted links on the handle.
export interface TransferState {
  readonly progress: number;
}

export function hostedPreparation(api: Api) {
  const transfers = new WeakMap<TransferState, Transfer>();
  const proofs: Proofs = new Map();
  function owns(id: string, hash: string) {
    const proof = proofs.get(hash);
    return proof?.id === id && proof.ownedUntil > Date.now();
  }
  async function advance(choice: VideoCandidate, signal: AbortSignal, state?: TransferState) {
    const candidate = validated(choice);
    let current: Transfer;
    let progress = 0;
    if (state === undefined) {
      current = await beginRemote(api, signal, candidate, proofs);
    } else {
      const prior = transfers.get(state);
      if (!prior || !sameFile(prior.candidate, candidate)) throw new RealDebridError("unsafe");
      transfers.delete(state);
      current = prior;
      const result = await poll(api, signal, current);
      if (result.choice) {
        if (proofs.get(candidate.hash) === current) proofs.delete(candidate.hash);
        current.ownedUntil = 0;
        return { ready: true, candidate: result.choice.candidate } as const;
      }
      progress = result.progress;
    }
    const next = { progress };
    transfers.set(next, current);
    return { ready: false, progress, state: next } as const;
  }
  return { advance, owns };
}
