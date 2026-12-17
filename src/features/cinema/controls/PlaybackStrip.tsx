import type { PlaybackPosition } from "../../../lib/cinema";
import { Icon } from "../../../ui/primitives/icon";
import { useEpisodeActivation } from "../../../ui/use-episode-activation";
import { clock } from "./clock";
import "./playback-strip.css";

interface Props {
  code: string;
  progress?: PlaybackPosition | undefined;
  replay?: boolean;
  lookup?: boolean;
  compact?: boolean;
  disabled?: boolean;
  onOpen: (trigger: HTMLButtonElement) => void;
}

export function PlaybackStrip({
  code,
  progress,
  replay,
  lookup,
  compact,
  disabled,
  onOpen,
}: Props) {
  const time = !lookup && progress && progress.duration > 0 ? progress : null;
  const position =
    !replay && time && time.position > 0 && time.position < time.duration ? time.position : 0;
  const elapsed = clock(position);
  const action = lookup ? "Find a stream" : replay ? "Replay" : position ? "Resume" : "Play";
  const timing = time && !compact ? elapsed + " / " + clock(time.duration) : "";
  const spoken = timing || (position ? elapsed : "");
  const label = action + (lookup ? " for " : " ") + code + (spoken ? " at " + spoken : "");
  const activate = useEpisodeActivation(label, onOpen);
  const icon = lookup ? "search" : replay ? "retry" : "play";
  const progressLine = time && (
    <span className="playback-line" aria-hidden="true">
      <span style={{ transform: `scaleX(${String(position / time.duration)})` }} />
    </span>
  );
  return (
    <>
      {compact && position > 0 && (
        <span aria-hidden="true" className="playback-elapsed">
          {progressLine}
          {elapsed}
        </span>
      )}
      <button
        type="button"
        className={compact ? "episode-play" : "playback-strip"}
        data-resume={!!position || undefined}
        data-play={icon === "play" || undefined}
        aria-label={label}
        title={label}
        disabled={disabled}
        {...activate}
      >
        <Icon name={icon} />
        {!compact && <span>{timing || action}</span>}
        {!compact && progressLine}
      </button>
    </>
  );
}
