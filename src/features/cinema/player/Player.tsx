import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { CloseButton, Button } from "../../../ui/primitives/button";
import { Icon } from "../../../ui/primitives/icon";
import { useDialogPress } from "../../../ui/use-dialog-press";
import { PlaybackChoices } from "../../settings/PlaybackChoices";
import { ignoreHeldEnter } from "../../show/components/use-show-dialog";
import { clock } from "../controls/clock";
import { useFrame } from "./use-frame";
import { usePlayback, type Source } from "./use-playback";
import "./player.css";

interface PlayerProps extends Source {
  title: string;
  trigger: HTMLElement;
  onClose: () => void;
  onFailure?: () => void;
  feedback?: ReactNode;
  onUncertain?: () => void;
}

export function Player(props: PlayerProps) {
  const { title, trigger, onClose, onFailure, feedback } = props;
  const { video, state, session, stage } = usePlayback(props);
  const { dialog, close } = useFrame(trigger, () => {
    session.current?.stop();
    if (state.failed || !state.tracks) props.onUncertain?.();
  });
  const { playing, failed, ended, message } = state;
  const tracks = ended ? undefined : state.tracks;
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (ended && document.activeElement === document.body)
      closeButton.current?.focus({ preventScroll: true });
  }, [ended]);
  const frame = useRef<HTMLDivElement>(null);
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      className="cinema-player"
      {...useDialogPress()}
      onKeyDown={ignoreHeldEnter}
      onCancel={(event) => {
        event.preventDefault();
        close(onClose);
      }}
    >
      <div ref={frame} className="cinema-screen">
        <header>
          <div>
            <small>Celbound Cinema</small>
            <h2>{title}</h2>
          </div>
          <CloseButton
            ref={closeButton}
            onClick={() => {
              close(onClose);
            }}
          />
        </header>
        <div ref={stage} className="cinema-stage" hidden={failed || ended}>
          {!props.screen && (
            <video
              ref={video}
              aria-label={title}
              crossOrigin="anonymous"
              playsInline
              preload="auto"
              disablePictureInPicture
              disableRemotePlayback
              controlsList="nodownload noremoteplayback"
              onContextMenu={(event) => {
                event.preventDefault();
              }}
            >
              {props.sampleCaptions && (
                <track kind="captions" src={props.sampleCaptions} srcLang="en" label="English" />
              )}
            </video>
          )}
          {tracks && (
            <>
              <button
                type="button"
                className="cinema-toggle"
                aria-label={playing ? "Pause" : "Play"}
                onClick={() => {
                  if (playing) video.current?.pause();
                  else void session.current?.play();
                }}
              >
                {playing ? <span aria-hidden="true">Ⅱ</span> : <Icon name="play" />}
              </button>
              <Transport
                title={title}
                state={state}
                onSeek={(seconds) => {
                  if (video.current) video.current.currentTime = seconds;
                }}
              />
            </>
          )}
        </div>
        {failed ? (
          <div role="alert">
            <p>{message}</p>
            {onFailure && (
              <Button
                type="button"
                onClick={() => {
                  close(onFailure);
                }}
              >
                Where to watch
              </Button>
            )}
          </div>
        ) : (
          <>
            <PlaybackStatus message={message} />
            {tracks && (
              <>
                <div className="cinema-tools">
                  <button
                    type="button"
                    onClick={() => {
                      if (video.current) video.current.muted = !video.current.muted;
                    }}
                  >
                    {state.muted ? "Unmute" : "Mute"}
                  </button>
                  <Fullscreen frame={frame} />
                </div>
                <PlaybackChoices
                  compact
                  scope={title}
                  value={tracks.selected}
                  options={tracks}
                  onChange={(next) => {
                    session.current?.select(next);
                  }}
                />
              </>
            )}
          </>
        )}
        {feedback}
      </div>
    </dialog>
  );
}

function PlaybackStatus({ message }: { message: string }) {
  // Keep the previous line in the fold until it closes, away from the live region.
  const [last, setLast] = useState(message);
  if (message && message !== last) setLast(message);
  return (
    <div className="cinema-message" role="status" data-open={!!message}>
      <div aria-hidden={!message}>
        <p>{message || last}</p>
      </div>
    </div>
  );
}

function Transport({
  title,
  onSeek,
  state,
}: {
  title: string;
  onSeek: (seconds: number) => void;
  state: ReturnType<typeof usePlayback>["state"];
}) {
  const { position, duration } = state;
  return (
    <div className="cinema-timeline">
      <span>{clock(position)}</span>
      <input
        type="range"
        min={0}
        max={duration}
        step="any"
        value={position}
        aria-label={"Seek " + title}
        aria-valuetext={clock(position) + " of " + clock(duration)}
        onChange={(event) => {
          onSeek(event.target.valueAsNumber);
        }}
      />
      <span>{clock(duration)}</span>
    </div>
  );
}

function Fullscreen({ frame }: { frame: RefObject<HTMLDivElement | null> }) {
  const [expanded, setExpanded] = useState(false);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    function change() {
      setExpanded(document.fullscreenElement === frame.current);
    }
    document.addEventListener("fullscreenchange", change);
    return () => {
      document.removeEventListener("fullscreenchange", change);
    };
  }, [frame]);
  function fullscreen() {
    if (!frame.current) return;
    const action =
      document.fullscreenElement === frame.current
        ? document.exitFullscreen()
        : frame.current.requestFullscreen();
    void action.catch(() => {
      setBlocked(true);
    });
  }
  return (
    <>
      {document.fullscreenEnabled && (
        <button type="button" onClick={fullscreen}>
          {expanded ? "Exit fullscreen" : "Fullscreen"}
        </button>
      )}
      {blocked && <span role="status">Fullscreen unavailable.</span>}
    </>
  );
}
