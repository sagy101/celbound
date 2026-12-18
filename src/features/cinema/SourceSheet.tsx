import { useLayoutEffect, useRef, useState } from "react";
import type { LockedWriteCode } from "../../integrations/real-debrid/client";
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

const checkAccount =
  " Playback is locked. Check your Real-Debrid account before reconnecting in Settings.";
const lockedMessages = {
  "file-refused": "Real-Debrid refused this file." + checkAccount,
  "transfer-limit": "Real-Debrid reports a transfer limit on this account." + checkAccount,
  "network-refused": "Real-Debrid refused access from this network." + checkAccount,
  "transfer-invalid": "Real-Debrid says this transfer is invalid or unsupported." + checkAccount,
  "traffic-exhausted":
    "Real-Debrid reports a traffic limit. Review your Remote Traffic allowance." + checkAccount,
  "file-unavailable": "This file is unavailable on Real-Debrid." + checkAccount,
  reconcile: "A transfer or link may already exist. Don’t retry." + checkAccount,
} satisfies Record<LockedWriteCode, string>;

const messages = {
  ...lockedMessages,
  searching: "Checking for this episode…",
  ready: "Open this episode in the Celbound player.",
  preparable:
    "Real-Debrid may add a transfer to your account. Private Railway playback uses paid Remote Traffic. Closing won’t cancel the transfer.",
  opening: "Getting this episode ready…",
  missing: "No confirmed stream for this episode. Check the show’s Where to watch listings.",
  stale:
    "The episode selection changed. Close this sheet and choose the episode again in Where to watch.",
  failed: "Couldn’t open this episode. Try again or check Where to watch on the show.",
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
  preparing?: boolean | undefined;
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
  preparing = progress !== undefined,
}: SourceSheetProps) {
  const { dialog, close } = useFrame(trigger, onCancel);
  const exit = useRef<HTMLButtonElement>(null);
  const transfer = status === "opening" && preparing;
  const canCancel = status === "searching" || (status === "opening" && !transfer);
  let message = messages[status];
  if (status === "ready" && options.length > 1)
    message = "Select a release, then confirm playback.";
  if (transfer) message = progress === 100 ? "Finishing preparation…" : "Preparing on Real-Debrid…";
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
          {canCancel ? "Cancel" : "Close"}
        </button>
      </header>
      <h2>{title}</h2>
      <p role="status">
        <span key={status}>{message}</span>
      </p>
      {transfer && <TransferMeter progress={progress} />}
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
      {onListings && (canRetry || Object.hasOwn(lockedMessages, status)) && (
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

function TransferMeter({ progress }: Pick<SourceSheetProps, "progress">) {
  const value = progress !== undefined && progress >= 0 && progress <= 100 ? progress : undefined;
  return (
    <>
      <div className="transfer-meter">
        <progress aria-label="Episode preparation" max={100} value={value} />
        {value !== undefined && <strong aria-hidden="true">{value}%</strong>}
      </div>
      <p>Keep this open for playback. Closing won’t cancel the transfer.</p>
    </>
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
          ? "I have permission to copy and play this ad-free episode."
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
        <Icon name="play" />
        {transfer ? "Prepare & play" : "Play"}
      </Button>
    </>
  );
}
