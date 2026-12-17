import type { TrackEvidence } from "./track-evidence";
import type { useSaves } from "./use-saves";
import { useEffect, useRef, useState } from "react";
import { episodeCode } from "../show/components/show-print";
import { recoveryTarget, type Recovery } from "./DeliveryRecovery";
import type { Device } from "./connection";
import { locksWrites } from "../../integrations/real-debrid/client";
import { RealDebridError } from "../../integrations/real-debrid/transport";
import type { PlaybackTarget } from "../../lib/cinema";
import { deliverEpisode, resolveEpisode, type PickedFile } from "./resolve";
import type { SourceStatus } from "./SourceSheet";

type Movie = NonNullable<Awaited<ReturnType<typeof deliverEpisode>>>;
interface Opening {
  trigger: HTMLElement;
  target: PlaybackTarget;
  title: string;
  destination: ReturnType<typeof recoveryTarget>;
  files?: PickedFile[];
  evidence?: (TrackEvidence | undefined)[];
  status: SourceStatus;
  progress?: number;
  preparing?: boolean;
  movie?: Movie & {
    onEvidence: (evidence: TrackEvidence) => void;
    actions: ReturnType<ReturnType<typeof useSaves>["forSession"]>;
  };
}

export function useSource(
  client: Device | null,
  attach: ReturnType<typeof useSaves>["forSession"],
) {
  const [ready, verify] = useState<PlaybackTarget | null>(null);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      verify(null);
    }, 600000);
    return () => {
      clearTimeout(timer);
    };
  }, [ready]);
  const [restriction, restrict] = useState<"locked" | Recovery | null>(null);
  const [source, set] = useState<Opening | null>(null);
  const operation = useRef<AbortController | null>(null);
  function cancel() {
    operation.current?.abort();
  }
  function close() {
    cancel();
    set(null);
  }
  useEffect(
    () => () => {
      operation.current?.abort();
    },
    [],
  );
  async function open(target: PlaybackTarget, trigger: HTMLElement) {
    if (!client || restriction) return;
    cancel();
    const controller = new AbortController();
    operation.current = controller;
    const signal = AbortSignal.any([controller.signal, client.client.signal]);
    const title = episodeCode(target.season, target.episode);
    const request = {
      target,
      title,
      trigger,
      destination: recoveryTarget(trigger),
    };
    verify(null);
    set({ ...request, status: "searching" });
    try {
      const result = await resolveEpisode(client, target, signal);
      if (signal.aborted) return;
      if (typeof result === "string") {
        set({ ...request, status: result });
        return;
      }
      const { files } = result;
      const status = files[0]?.action ?? "missing";
      if (status === "ready") verify(target);
      const evidence = files.map(({ candidate }) => client.tracks.read(target, candidate));
      set({ ...request, status, files, evidence, title: title + " · " + result.title });
    } catch {
      if (!signal.aborted) set({ ...request, status: "failed" });
    }
  }
  async function play(index: number) {
    const file = source?.files?.[index];
    if (!client || !file || !operation.current || source.status !== file.action) return;
    const signal = AbortSignal.any([operation.current.signal, client.client.signal]);
    const { trigger, target, title, destination } = source;
    const request = {
      trigger,
      target,
      title,
      destination,
      preparing: file.action === "preparable",
    };
    set({ ...request, status: "opening" });
    try {
      const movie = await deliverEpisode(client, file, signal, (progress) => {
        if (!signal.aborted) set({ ...request, status: "opening", progress });
      });
      if (signal.aborted) return;
      verify(movie ? target : null);
      set(
        movie
          ? {
              ...request,
              status: "ready",
              movie: {
                ...movie,
                onEvidence: (evidence) => {
                  client.tracks.record(target, file.candidate, evidence);
                },
                actions: attach(movie.session, target),
              },
            }
          : { ...request, status: "stale" },
      );
    } catch (error) {
      const locked =
        error instanceof RealDebridError && locksWrites(error.code) ? error.code : null;
      // Cancelling the sheet cannot roll back a provider write. Mirror the client's
      // lock even when the sheet has closed, without affecting a new connection.
      if (client.client.signal.aborted || (signal.aborted && !locked)) return;
      if (locked) restrict({ ...destination, warn: signal.aborted });
      verify(null);
      if (signal.aborted) return;
      set({ ...request, status: locked ?? "failed" });
    }
  }
  return {
    source,
    open,
    play,
    cancel,
    close,
    ready,
    restriction,
    restrict,
    reset: () => {
      restrict(null);
      verify(null);
      close();
    },
  };
}
