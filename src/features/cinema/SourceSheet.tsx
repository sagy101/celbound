import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../ui/primitives/button";
import { Icon } from "../../ui/primitives/icon";
import { useDialogPress } from "../../ui/use-dialog-press";
import { ignoreHeldEnter } from "../show/components/use-show-dialog";
import { useFrame } from "./player/use-frame";
import type { TrackEvidence } from "./track-evidence";
import { TrackBadges } from "./TrackBadges";
import type { PlaybackPreferences, VideoCandidate } from "../../lib/cinema";
import { ReleasePicker } from "./ReleasePicker";
import "./source-sheet.css";

const messages = {
  searching: "Checking for this episode…",
  ready: "Open this episode in the Celbound player.",
  preparable:
    "This episode needs a transfer to your Real-Debrid account. The transfer may continue after you close this sheet.",
  opening: "Getting this episode ready…",
  missing: "No confirmed stream for this episode. Check the show’s Where to watch listings.",
  stale:
    "The episode selection changed. Close this sheet and choose the episode again in Where to watch.",
  failed: "Couldn’t open this episode. Try again or check Where to watch on the show.",
  reconcile:
    "A transfer or link may already exist. Don’t retry. Check your Real-Debrid account before reconnecting.",
};

export type SourceStatus = keyof typeof messages;

interface SourceSheetProps {
  trigger: HTMLElement;
  title: string;
  status: SourceStatus;
  onCancel: () => void;
  onClose: () => void;
  options?: readonly VideoCandidate[] | undefined;
  preferences: PlaybackPreferences;
  evidence?: readonly (TrackEvidence | undefined)[] | undefined;
  onPlay: (index: number) => void;
  onRetry: () => void;
  onListings?: () => void;
  progress?: number | undefined;
}

export function SourceSheet({
  trigger,
  title,
  status,
  onCancel,
  onClose,
  options = [],
  preferences,
  evidence,
  onPlay,
  onRetry,
  onListings,
  progress,
}: SourceSheetProps) {
  const { dialog, close } = useFrame(trigger, onCancel);
  const exit = useRef<HTMLButtonElement>(null);
  const busy = status === "searching" || status === "opening";
  const canRetry = status === "missing" || status === "failed";
  function dismiss() {
    close(onClose);
  }
  // A result can withdraw the focused action. Keep focus on a safe, stable control.
  useLayoutEffect(() => {
    if (!dialog.current?.contains(document.activeElement)) exit.current?.focus();
  }, [dialog, status, title]);
  return (
    <dialog
      {...useDialogPress()}
      ref={dialog}
      className="cinema-source"
      aria-label={title}
      onKeyDown={ignoreHeldEnter}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <header>
        <small>Celbound Cinema</small>
        <button type="button" className="paper-button" ref={exit} onClick={dismiss}>
          {busy ? "Cancel" : "Close"}
        </button>
      </header>
      <h2>{title}</h2>
      <p role="status">
        <span key={status}>
          {status === "ready" && options.length > 1
            ? "Select a release, then confirm playback."
            : messages[status]}
        </span>
      </p>
      {status === "opening" && progress !== undefined && (
        <progress aria-label="Episode preparation" max={100} value={progress} />
      )}
      {(status === "ready" || status === "preparable") && (
        <ConfirmSource
          key={status + title}
          options={options}
          preferences={preferences}
          evidence={evidence}
          transfer={status === "preparable"}
          onPlay={onPlay}
        />
      )}
      {canRetry && (
        <Button type="button" onClick={onRetry}>
          <Icon name="retry" /> Retry
        </Button>
      )}
      {onListings && (canRetry || status === "reconcile") && (
        <Button
          type="button"
          onClick={() => {
            close(onListings);
          }}
        >
          <Icon name="screen" /> Where to watch
        </Button>
      )}
    </dialog>
  );
}

function ConfirmSource({
  transfer,
  options,
  preferences,
  evidence,
  onPlay,
}: Pick<SourceSheetProps, "preferences" | "evidence"> & {
  transfer: boolean;
  options: readonly VideoCandidate[];
  onPlay: (index: number) => void;
}) {
  const [selected, setSelected] = useState(options.length > 1 ? -1 : 0);
  const [confirmed, setConfirmed] = useState(false);
  return (
    <>
      {!transfer && options.length <= 1 && (
        <div className="source-tracks">
          <TrackBadges preferences={preferences} evidence={evidence?.[0]} />
        </div>
      )}
      {options.length > 1 && (
        <ReleasePicker
          preferences={preferences}
          evidence={evidence}
          options={options}
          selected={selected}
          onSelect={(index) => {
            setSelected(index);
            setConfirmed(false);
          }}
        />
      )}
      <label>
        <input
          type="checkbox"
          disabled={selected < 0}
          checked={confirmed}
          onChange={(event) => {
            setConfirmed(event.currentTarget.checked);
          }}
        />
        {transfer
          ? "I have permission to copy this ad-free episode."
          : "I have permission to play this ad-free episode."}
      </label>
      <Button
        type="button"
        disabled={!confirmed || selected < 0}
        onClick={() => {
          setConfirmed(false);
          onPlay(selected);
        }}
      >
        {!transfer && <Icon name="play" />}
        {transfer ? "Start transfer" : "Play"}
      </Button>
    </>
  );
}
