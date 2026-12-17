import type { PlaybackPreferences } from "../../lib/cinema";
import { Icon } from "../../ui/primitives/icon";
import { playbackPreferencesSchema } from "./playback-preferences";
import "./playback-choices.css";

interface Choice {
  value: string;
  label?: string;
}

const names = new Map(
  Object.entries({
    original: "Original",
    ja: "Japanese",
    en: "English",
    he: "Hebrew",
    off: "Off",
  }),
);

export function PlaybackChoices({
  value,
  onChange,
  options,
  scope,
  disabled = false,
  compact = false,
}: {
  value: PlaybackPreferences;
  onChange: (next: PlaybackPreferences) => void;
  options?: { audio: readonly Choice[]; subtitles: readonly Choice[] };
  scope?: string;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <div className={compact ? "playback-choices compact" : "playback-choices"}>
      {(["audio", "subtitles"] as const).map((track) => {
        const label = track === "audio" ? "Audio" : "Subtitles";
        const choices: readonly Choice[] = options
          ? options[track]
          : playbackPreferencesSchema.shape[track].options.map((value) => ({ value }));
        return (
          <label key={track}>
            <Icon name={track} />
            {!compact && label}
            <select
              aria-label={scope ? `${label} ${scope}` : label}
              disabled={disabled}
              value={value[track]}
              onChange={(event) => {
                onChange({ ...value, [track]: event.target.value });
              }}
            >
              {choices.map(({ value: key, label }) => (
                <option value={key} key={key}>
                  {options && key === "original" ? "File audio" : (label ?? names.get(key) ?? key)}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </div>
  );
}
