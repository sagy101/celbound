import { useEffect, useRef, useState } from "react";
import type { PlaybackPreferences } from "../../lib/cinema";
import { connectRealDebrid, type RealDebrid } from "../../integrations/real-debrid/client";
import { closeConnection, deletePositions, playbackAccount, saveDefaults } from "./commands";
import {
  playbackPreferencesSchema,
  defaultPlaybackPreferences,
} from "../settings/playback-preferences";

type Profile = Awaited<ReturnType<typeof playbackAccount>>;
export interface Device extends Omit<Profile, "grant"> {
  client: RealDebrid;
  headers: { "x-cinema-tab": string };
}

export function useConnection(enabled: boolean) {
  const [device, update] = useState<Device | null>(null);
  const [cleanupFailed, warn] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
    },
    [enabled],
  );
  async function connect(token: string) {
    pending.current?.abort();
    warn(false);
    const operation = new AbortController();
    pending.current = operation;
    const { signal } = operation;
    const { grant, ...profile } = await playbackAccount({ signal });
    const headers = { "x-cinema-tab": grant };
    function release() {
      if (pending.current === operation) update(null);
      void closeConnection({ headers }).catch(() => {
        warn(true);
      });
    }
    signal.addEventListener("abort", release, { once: true });
    try {
      signal.throwIfAborted();
      const client = await connectRealDebrid(token, signal);
      if (signal.aborted) {
        client.disconnect();
        return;
      }
      signal.addEventListener(
        "abort",
        () => {
          client.disconnect();
        },
        { once: true },
      );
      client.signal.addEventListener(
        "abort",
        () => {
          operation.abort();
        },
        { once: true },
      );
      update({ ...profile, headers, client });
    } catch (error) {
      operation.abort();
      throw error;
    }
  }
  function disconnect() {
    pending.current?.abort();
    pending.current = null;
    update(null);
    return Promise.resolve();
  }
  async function save(next: PlaybackPreferences) {
    if (!device) return false;
    const result = await saveDefaults({
      headers: device.headers,
      signal: device.client.signal,
      data: playbackPreferencesSchema.parse({ ...next, revision: device.preferences.revision }),
    });
    update((current) =>
      current?.client === device.client ? { ...current, preferences: result.preferences } : current,
    );
    return result.saved;
  }
  async function erase() {
    if (!device) throw Error("Playback disconnected");
    await deletePositions({ headers: device.headers, signal: device.client.signal });
    update((current) =>
      current?.client === device.client ? { ...current, positions: [] } : current,
    );
  }
  return {
    device,
    connect,
    disconnect,
    save,
    erase,
    cleanupFailed,
    preferences: device?.preferences ?? defaultPlaybackPreferences,
  };
}
