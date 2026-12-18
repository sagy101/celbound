import { supportsRealDebrid } from "../../integrations/real-debrid/client";
import {
  useSyncExternalStore,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { CinemaContext, type CinemaAccess } from "./context";
import { activeDirectory, DeliveryRecovery } from "./DeliveryRecovery";
import { useSource } from "./use-source";
import { useConnection } from "./connection";
import { useSaves } from "./use-saves";
import { ServiceAlternatives } from "./ServiceAlternatives";
import { SourceSheet } from "./SourceSheet";
import { Player } from "./player/Player";
import type { PlaybackPosition, PlaybackPreferences, PlaybackTarget } from "../../lib/cinema";
import sampleUrl from "./player/setup.webm?url";
import sampleCaptions from "./player/setup.vtt?url";
import "./cinema.css";

const key = (target: Pick<PlaybackTarget, "episodeId" | "addedAt">) =>
  target.addedAt + "/" + String(target.episodeId);

const subscribe = () => () => undefined;
export default function Cinema({
  children,
  enabled,
  remote = false,
}: {
  children: ReactNode;
  enabled: boolean;
  remote?: boolean;
}) {
  const available = useSyncExternalStore(subscribe, supportsRealDebrid, () => false);
  const connected = enabled && available;
  const account = useConnection(connected, remote);
  const device = account.device;
  const [alternative, showAlternative] = useState<{
    target: PlaybackTarget;
    trigger: HTMLElement;
  } | null>(null);
  const [sample, setSample] = useState<HTMLElement | null>(null);
  if (!connected && sample) setSample(null);
  const [overrides, choose] = useState(new Map<string, PlaybackPreferences>());
  const [activity, change] = useState(new Map<string, PlaybackPosition | null>());
  const saved = useMemo(
    () => new Map(device?.positions.map((p) => [key(p), p])),
    [device?.positions],
  );
  const feedback = useSaves(device, (target, item) => {
    change((previous) => {
      const k = key(target);
      return new Map(previous).set(k, item.consumed ? null : item.progress);
    });
  });
  const {
    source,
    open,
    close,
    play,
    cancel,
    ready,
    restriction,
    restrict,
    reset: resetSource,
  } = useSource(device, feedback.forSession);
  const resetConnection = useEffectEvent(() => {
    feedback.reset();
    resetSource();
    setSample(null);
    showAlternative(null);
    choose(new Map());
    change(new Map());
  });
  const client = device?.client;
  useEffect(() => {
    if (!client) return;
    const { signal } = client;
    const reset = () => {
      resetConnection();
    };
    signal.addEventListener("abort", reset, { once: true });
    return () => {
      signal.removeEventListener("abort", reset);
    };
  }, [client]);
  const access: CinemaAccess = {
    remote,
    status: device ? "connected" : "setup",
    connect: account.connect,
    ...(!remote && {
      connectSaved: account.connectSaved,
      hasSaved: account.hasSaved,
      forget: account.forget,
    }),
    disconnect: account.disconnect,
    preferences: account.preferences,
    save: account.save,
    erase: async () => {
      await account.erase();
      feedback.reset();
      change(new Map());
    },
    sample: setSample,
    override: (target, next) => {
      choose((prev) => new Map(prev).set(key(target), next));
    },
    episode(target) {
      if (!device || restriction) return null;
      const k = key(target);
      const tracks = overrides.get(k);
      const progress = activity.has(k) ? activity.get(k) : saved.get(k);
      return {
        ready: !!ready && key(ready) === k,
        ...(progress ? { progress } : {}),
        ...(tracks ? { tracks } : {}),
      };
    },
    open: (target, trigger) => {
      void open(target, trigger);
    },
  };
  const receipt = feedback.notice && (
    <div role="status" className="cinema-receipt">
      {feedback.notice.message}
      {feedback.notice.undo && (
        <button
          type="button"
          disabled={feedback.busy}
          onClick={() => {
            void feedback.undo();
          }}
        >
          Undo
        </button>
      )}
    </div>
  );
  const movie = source?.movie;
  const preferences = (source && overrides.get(key(source.target))) ?? account.preferences;
  const status = connected && device && !movie ? receipt : null;
  const recovery =
    device && !source && !alternative && restriction !== "locked" ? restriction : null;
  const cleanupFailed = connected && account.cleanupFailed;
  function listings() {
    close();
    // Returning to an already open directory preserves its selection and focus.
    if (source && !activeDirectory(source.destination.directory))
      showAlternative({
        target: source.target,
        trigger: source.trigger.isConnected
          ? source.trigger
          : (source.destination.anchor ?? source.trigger),
      });
  }
  return (
    <CinemaContext value={connected ? access : null}>
      {children}
      {device && alternative && (
        <CinemaContext value={null}>
          <ServiceAlternatives
            {...alternative}
            onClose={() => {
              showAlternative(null);
            }}
          />
        </CinemaContext>
      )}
      {device &&
        source &&
        (!movie ? (
          <SourceSheet
            status={source.status}
            title={source.title}
            trigger={source.trigger}
            onCancel={cancel}
            onListings={listings}
            onClose={close}
            preferences={preferences}
            evidence={source.evidence}
            options={source.files?.map(({ candidate }) => candidate)}
            onPlay={(index) => {
              void play(index);
            }}
            onRetry={() => {
              void open(source.target, source.trigger);
            }}
            preparing={source.preparing === true}
            progress={source.progress}
          />
        ) : (
          <Player
            key={movie.session}
            {...movie.actions}
            title={source.title}
            url={movie.url}
            screen={movie.screen}
            onUncertain={() => {
              restrict({ ...source.destination, warn: true });
            }}
            initialTime={
              movie.progress && movie.progress.position < movie.progress.duration
                ? movie.progress.position
                : 0
            }
            initialDuration={movie.progress?.duration}
            preferences={preferences}
            onEvidence={movie.onEvidence}
            trigger={source.trigger}
            feedback={feedback.notice?.session === movie.session ? receipt : null}
            onClose={close}
            onFailure={listings}
            onTracks={(tracks) => {
              movie.actions.onTracks(tracks);
              access.override(source.target, tracks);
            }}
          />
        ))}
      {connected && sample && (
        <Player
          title="Playback test"
          trigger={sample}
          url={sampleUrl}
          sampleCaptions={sampleCaptions}
          initialTime={0}
          preferences={{ audio: "original", subtitles: "en" }}
          onTracks={() => undefined}
          onSample={() => undefined}
          onClose={() => {
            setSample(null);
          }}
        />
      )}
      {(status !== null || recovery !== null || cleanupFailed) && (
        <DeliveryRecovery recovery={recovery} onDone={restrict}>
          {status}
          {cleanupFailed && (
            <p role="alert" className="cinema-receipt">
              Disconnected locally. Couldn’t confirm server sign-out.
            </p>
          )}
        </DeliveryRecovery>
      )}
    </CinemaContext>
  );
}
