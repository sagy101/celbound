import { useId } from "react";
import type { PlaybackPreferences, VideoCandidate } from "../../lib/cinema";
import type { TrackEvidence } from "./track-evidence";
import { TrackBadges } from "./TrackBadges";
import "./release-picker.css";

interface ReleasePickerProps {
  options: readonly VideoCandidate[];
  preferences: PlaybackPreferences;
  evidence?: readonly (TrackEvidence | undefined)[] | undefined;
  selected: number;
  onSelect: (index: number) => void;
}

function resolution(filename: string) {
  const tags = filename.toLowerCase().split(/[. _()[\]-]+/u);
  const episode = tags.findIndex((tag) => /^s\d+e\d+$/u.test(tag));
  const resolutions = tags.slice(episode + 1).filter((tag) => /^(480|720|1080|2160)p$/u.test(tag));
  return resolutions.length === 1 ? resolutions[0] : "—";
}

export function ReleasePicker({
  options,
  selected,
  onSelect,
  preferences,
  evidence,
}: ReleasePickerProps) {
  const name = useId();
  if (options.length < 2 || options.length > 3) return null;
  return (
    <fieldset className="release-picker">
      <legend>Choose a release</legend>
      <div className="release-options">
        {options.map(({ filename }, index) => (
          <label key={index}>
            <input
              type="radio"
              name={name}
              checked={selected === index}
              onChange={() => {
                onSelect(index);
              }}
            />
            <span className="release-number">{String(index + 1).padStart(2, "0")}</span>
            <strong>{resolution(filename)}</strong>
            <TrackBadges preferences={preferences} evidence={evidence?.[index]} />
          </label>
        ))}
        {options[selected] && (
          <span
            aria-hidden="true"
            className="release-bookmark"
            style={{
              height: String(100 / options.length) + "%",
              transform: "translateY(" + String(selected * 100) + "%)",
            }}
          />
        )}
      </div>
    </fieldset>
  );
}
