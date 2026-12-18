import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { PlaybackPreferences, PlaybackSample } from "../../../lib/cinema";
import type { TrackEvidence } from "../track-evidence";
import { bindTracks, type TrackChoices } from "./tracks";
import { observePlayback } from "./samples";

import type { MediaScreen } from "./media-screen";
export interface Source {
  screen?: MediaScreen | undefined;
  url: string;
  sampleCaptions?: string | undefined;
  initialTime: number;
  initialDuration?: number | undefined;
  preferences: PlaybackPreferences;
  onSample: (sample: PlaybackSample) => void;
  onTracks: (tracks: PlaybackPreferences) => void;
  onEvidence?: (evidence: TrackEvidence) => void;
}

interface State {
  tracks?: TrackChoices;
  message: string;
  position: number;
  duration: number;
  playing: boolean;
  muted: boolean;
  failed: boolean;
  ended: boolean;
}

function supportsEpisode(video: HTMLVideoElement, source: Source) {
  const { duration, seekable } = video;
  const { initialTime, initialDuration } = source;
  return (
    video.videoWidth > 0 &&
    Number.isFinite(duration) &&
    duration > 0 &&
    (initialDuration === undefined || duration === initialDuration) &&
    initialTime >= 0 &&
    initialTime < duration &&
    seekable.length === 1 &&
    seekable.start(0) === 0 &&
    seekable.end(0) >= duration
  );
}

function connect(
  video: HTMLVideoElement,
  source: Source,
  update: (change: Partial<State>) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const { initialTime, onSample } = source;
  let selected: PlaybackPreferences | undefined;
  const record = observePlayback(
    video,
    (event) => {
      if (event.event === "tracks" && selected) source.onTracks(selected);
      onSample(event);
    },
    signal,
  );
  let ready = false;
  let trackLost = false;
  let tracks: ReturnType<typeof bindTracks> | undefined;
  let deadline: number;

  function finish(event: "end" | "stop") {
    if (signal.aborted) return;
    ready = false;
    controller.abort();
    window.clearTimeout(deadline);
    record(event);
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
  function stop() {
    finish("stop");
  }
  function fail() {
    stop();
    update({ failed: true, playing: false, message: "Can’t play this episode on this device." });
  }
  function wait() {
    window.clearTimeout(deadline);
    deadline = window.setTimeout(fail, 20000);
  }
  async function play() {
    if (!ready) return;
    wait();
    trackLost = false;
    update({ message: "Starting…" });
    try {
      await video.play();
    } catch (error) {
      const MediaException = video.ownerDocument.defaultView?.DOMException ?? DOMException;
      if (signal.aborted || (error instanceof MediaException && error.name === "AbortError"))
        return;
      if (error instanceof MediaException && error.name === "NotAllowedError") {
        window.clearTimeout(deadline);
        update({ message: "Press Play to start." });
      } else fail();
    }
  }
  function select(next: PlaybackPreferences) {
    if (!tracks || signal.aborted) return;
    tracks.select(next);
    record("tracks");
  }

  function lost() {
    trackLost = true;
    video.pause();
    update({ message: "A language became unavailable. Check your choices before playing." });
  }

  video.addEventListener(
    "canplay",
    () => {
      if (ready) return;
      if (!supportsEpisode(video, source)) {
        fail();
        return;
      }
      const { duration } = video;
      ready = true;
      window.clearTimeout(deadline);
      tracks = bindTracks(
        video,
        source.preferences,
        signal,
        (choices) => {
          selected = choices.selected;
          update({ tracks: choices });
        },
        lost,
        source.onEvidence,
      );

      if (initialTime > 0) video.currentTime = initialTime;
      update({
        duration,
        position: initialTime,
        message: source.sampleCaptions
          ? "Play four quiet tones and check the captions. Nothing is saved."
          : tracks.prompt
            ? "Your browser can’t confirm your preferred tracks. Check audio and subtitles before playing."
            : "",
      });
      if (!source.sampleCaptions && !tracks.prompt && !document.hidden) void play();
    },
    { signal },
  );
  video.addEventListener(
    "ended",
    () => {
      finish("end");
      update({
        ended: true,
        playing: false,
        message: "Playback ended. Close and open this episode again to replay.",
      });
    },
    { signal },
  );
  video.addEventListener("error", fail, { signal });
  video.addEventListener(
    "playing",
    () => {
      window.clearTimeout(deadline);
      update({ playing: true, message: "" });
    },
    { signal },
  );
  video.addEventListener(
    "timeupdate",
    () => {
      update({ position: video.currentTime });
    },
    { signal },
  );
  video.addEventListener(
    "pause",
    () => {
      window.clearTimeout(deadline);
      update(trackLost ? { playing: false } : { playing: false, message: "" });
    },
    { signal },
  );
  video.addEventListener(
    "waiting",
    () => {
      if (!ready || video.paused) return;
      update({ message: "Buffering…" });
      record("stall");
      wait();
    },
    { signal },
  );
  video.addEventListener(
    "volumechange",
    () => {
      update({ muted: video.muted });
    },
    { signal },
  );
  wait();
  video.src = source.url;
  return { play, stop, select };
}

export function usePlayback(source: Source) {
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<ReturnType<typeof connect> | null>(null);
  const [state, setState] = useState<State>({
    position: 0,
    duration: 0,
    playing: false,
    muted: false,
    message: "Opening episode…",
    failed: false,
    ended: false,
  });
  const stage = useRef<HTMLDivElement>(null);
  const onSample = useEffectEvent(source.onSample);
  const onTracks = useEffectEvent(source.onTracks);
  const onEvidence = useEffectEvent((tracks: TrackEvidence) => {
    source.onEvidence?.(tracks);
  });
  const { screen, url, initialDuration, initialTime, sampleCaptions } = source;
  const [preferences] = useState(source.preferences);
  useLayoutEffect(() => {
    function invalidated() {
      session.current?.stop();
      setState((current) => ({
        ...current,
        failed: true,
        playing: false,
        message: "Can’t play this episode on this device.",
      }));
    }
    if (screen && stage.current) {
      try {
        video.current = screen.mount(stage.current, url, invalidated);
      } catch {
        invalidated();
        return;
      }
    }
    if (!video.current) return;
    const connection = connect(
      video.current,
      {
        url,
        initialTime,
        initialDuration,
        preferences,
        onSample,
        onTracks,
        onEvidence,
        sampleCaptions,
      },
      (change) => {
        setState((current) => ({ ...current, ...change }));
      },
    );
    session.current = connection;
    return connection.stop;
  }, [screen, url, initialDuration, initialTime, preferences, sampleCaptions]);
  return { video, state, session, stage };
}
