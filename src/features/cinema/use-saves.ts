import type { Device } from "./connection";
import { useRef, useState, useEffect } from "react";
import { useRouter } from "@tanstack/react-router";
import { updateShow } from "../show/commands";
import { undoHeaders } from "../show/undo-tab";
import { undoWindowMs, undoNotice } from "../show/undo-message";
import { playbackPreferencesSchema } from "../settings/playback-preferences";
import { recordSample } from "./commands";
import { samplesFor, type SavedSample } from "./send-samples";
import type { PlaybackPreferences, PlaybackTarget } from "../../lib/cinema";
import { episodeCode } from "../show/components/show-print";

interface Notice {
  session?: string | undefined;
  message: string;
  undo?: { showId: number; token: string; stop: () => void };
}
export function useSaves(
  device: Device | null,
  progress: (target: PlaybackTarget, saved: SavedSample) => void,
) {
  const router = useRouter();
  const [notice, show] = useState<Notice | null>(null);
  const active = useRef<ReturnType<typeof samplesFor> | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(
      () => {
        show(null);
      },
      notice.undo ? undoWindowMs : 8000,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [notice]);
  function refresh() {
    void router.invalidate().catch(() => {
      show((current) => ({ ...current, message: "Saved. Reload to see the change." }));
    });
  }
  async function undo() {
    const original = notice?.undo;
    if (!original || busy) return;
    original.stop();
    setBusy(true);
    try {
      const result = await updateShow({
        headers: undoHeaders(),
        data: { tmdbId: original.showId, action: { kind: "restore", token: original.token } },
      });
      if (result && "undo" in result) {
        show({ session: notice.session, message: undoNotice(result.undo).message });
        refresh();
      }
    } catch {
      show({ session: notice.session, message: "Couldn’t undo. Try again.", undo: original });
    } finally {
      setBusy(false);
    }
  }
  function forSession(session: string, target: PlaybackTarget) {
    const code = episodeCode(target.season, target.episode);
    if (!device) throw Error("Playback disconnected");
    const { client, headers } = device;
    const queue = samplesFor(
      session,
      (data) =>
        recordSample({
          headers,
          signal: client.signal,
          data: {
            sample: data.sample,
            ...(data.tracks
              ? {
                  tracks: playbackPreferencesSchema
                    .omit({ revision: true })
                    .parse({ audio: data.tracks.audio, subtitles: data.tracks.subtitles }),
                }
              : {}),
          },
        }),
      (saved) => {
        if (client.signal.aborted) return;
        progress(target, saved);
        const token = saved.receipt?.undoToken;
        if (!token) return;
        const message =
          code +
          (saved.completion === "estimated" ? " marked watched (estimated)" : " marked watched");
        show({ session, message, undo: { showId: target.showId, token, stop: queue.stop } });
        refresh();
      },
      (problem) => {
        show((current) =>
          current?.undo
            ? current
            : {
                session,
                message:
                  problem === "offline"
                    ? "Couldn’t save progress."
                    : "Progress changed elsewhere. Reopen to sync.",
              },
        );
      },
    );
    active.current = queue;
    let selected: PlaybackPreferences | undefined;
    return {
      onTracks: (tracks: PlaybackPreferences) => {
        selected = tracks;
      },
      onSample: (sample: Parameters<typeof queue.submit>[0]) => {
        void queue.submit(sample, sample.event === "tracks" ? selected : undefined);
      },
    };
  }
  function reset() {
    active.current?.stop();
    active.current = null;
    show(null);
  }
  return { notice, undo, busy, forSession, reset };
}
