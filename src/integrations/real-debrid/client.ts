import { authorize, check, RealDebridError, refusalCodes, type Api } from "./transport";
import { readyChoices, readyFile, deliver } from "./delivery";
import { hostedPreparation, prepare, type TransferState } from "./transfer";
import type { PlaybackMedia, VideoCandidate } from "../../lib/cinema";

export { supportsRealDebrid } from "./transport";
export type { TransferState } from "./transfer";

export type LockedWriteCode = "reconcile" | (typeof refusalCodes)[number];

export function locksWrites(code: RealDebridError["code"]): code is LockedWriteCode {
  return code === "reconcile" || refusalCodes.some((refusal) => refusal === code);
}

export interface RealDebrid {
  readonly signal: AbortSignal;
  ready(candidates: readonly VideoCandidate[], signal: AbortSignal): Promise<VideoCandidate | null>;
  readyChoices(
    candidates: readonly VideoCandidate[],
    signal: AbortSignal,
    excluded?: Set<string>,
  ): Promise<VideoCandidate[]>;
  deliver(candidate: VideoCandidate, signal: AbortSignal): Promise<PlaybackMedia>;
  prepareStep?(
    candidate: VideoCandidate,
    signal: AbortSignal,
    state?: TransferState,
  ): Promise<
    | { ready: true; candidate: VideoCandidate }
    | { ready: false; progress: number; state: TransferState }
  >;
  prepare(
    candidate: VideoCandidate,
    signal: AbortSignal,
    authorized: boolean,
    progress?: (percent: number) => void,
  ): Promise<PlaybackMedia>;
  disconnect(): void;
}

export async function connectRealDebrid(token: string, signal: AbortSignal): Promise<RealDebrid> {
  return device(await authorize(token, signal, "browser"), null);
}

export function device(
  session: Awaited<ReturnType<typeof authorize>>,
  resolveMedia: ((media: PlaybackMedia, signal: AbortSignal) => Promise<PlaybackMedia>) | null,
): RealDebrid {
  let writing = false;
  let writesLocked = false;
  const api: Api = async (signal, path, schema, fields, status) => {
    try {
      return await session.api(signal, path, schema, fields, status);
    } catch (error) {
      if (
        fields &&
        error instanceof RealDebridError &&
        (error.code === "unavailable" || error.code === "timeout" || error.code === "cancelled")
      ) {
        // The server may already have applied an interrupted POST. Never replay it.
        throw new RealDebridError("reconcile");
      }
      throw error;
    }
  };
  async function write<T>(signal: AbortSignal, action: (operation: AbortSignal) => Promise<T>) {
    check(signal);
    check(session.signal);
    if (writesLocked) throw new RealDebridError("reconcile");
    if (writing) throw new RealDebridError("conflict");
    writing = true;
    const operation = AbortSignal.any([signal, session.signal, AbortSignal.timeout(120000)]);
    try {
      return await action(operation);
    } catch (error) {
      if (error instanceof RealDebridError && locksWrites(error.code)) writesLocked = true;
      throw error;
    } finally {
      writing = false;
    }
  }
  function play(
    signal: AbortSignal,
    select: (operation: AbortSignal) => ReturnType<typeof readyFile>,
  ) {
    return write(signal, async (operation) => {
      const media = await deliver(api, operation, await select(operation));
      return resolveMedia ? await resolveMedia(media, operation) : media;
    });
  }
  const step = session.remote ? hostedPreparation(api) : null;
  return {
    signal: session.signal,
    disconnect: session.disconnect,
    async ready(candidates, signal) {
      const choice = await readyFile(api, signal, candidates);
      return choice?.candidate ?? null;
    },
    readyChoices(candidates, signal, excluded) {
      return readyChoices(api, signal, candidates, excluded, step?.owns);
    },
    deliver(candidate, signal) {
      return play(signal, (operation) => readyFile(api, operation, [candidate]));
    },
    ...(step && {
      prepareStep(candidate: VideoCandidate, signal: AbortSignal, state?: TransferState) {
        return write(signal, (operation) => step.advance(candidate, operation, state));
      },
    }),
    prepare(candidate, signal, authorized, progress) {
      if (session.remote) return Promise.reject(new RealDebridError("unsupported"));
      return play(signal, (operation) => prepare(api, operation, candidate, authorized, progress));
    },
  };
}
