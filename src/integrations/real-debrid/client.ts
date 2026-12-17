import { authorize, check, RealDebridError, type Api } from "./transport";
import { readyChoices, readyFile, prepare, deliver } from "./delivery";
import type { PlaybackMedia, VideoCandidate } from "../../lib/cinema";

export { supportsRealDebrid } from "./transport";

export interface RealDebrid {
  readonly signal: AbortSignal;
  ready(candidates: readonly VideoCandidate[], signal: AbortSignal): Promise<VideoCandidate | null>;
  readyChoices(
    candidates: readonly VideoCandidate[],
    signal: AbortSignal,
  ): Promise<VideoCandidate[]>;
  deliver(candidate: VideoCandidate, signal: AbortSignal): Promise<PlaybackMedia>;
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
  let reconcile = false;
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
  async function write(
    signal: AbortSignal,
    select: (operation: AbortSignal) => ReturnType<typeof readyFile>,
  ) {
    check(signal);
    check(session.signal);
    if (reconcile) throw new RealDebridError("reconcile");
    if (writing) throw new RealDebridError("conflict");
    writing = true;
    const operation = AbortSignal.any([signal, session.signal, AbortSignal.timeout(120000)]);
    try {
      const media = await deliver(api, operation, await select(operation));
      return resolveMedia ? await resolveMedia(media, operation) : media;
    } catch (error) {
      if (error instanceof RealDebridError && error.code === "reconcile") reconcile = true;
      throw error;
    } finally {
      writing = false;
    }
  }
  return {
    signal: session.signal,
    disconnect: session.disconnect,
    async ready(candidates, signal) {
      const choice = await readyFile(api, signal, candidates);
      return choice?.candidate ?? null;
    },
    readyChoices(candidates, signal) {
      return readyChoices(api, signal, candidates);
    },
    deliver(candidate, signal) {
      return write(signal, (operation) => readyFile(api, operation, [candidate]));
    },
    prepare(candidate, signal, authorized, progress) {
      if (session.remote) return Promise.reject(new RealDebridError("unsupported"));
      return write(signal, (operation) => prepare(api, operation, candidate, authorized, progress));
    },
  };
}
