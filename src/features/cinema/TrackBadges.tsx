import type { PlaybackPreferences } from "../../lib/cinema";
import { Icon } from "../../ui/primitives/icon";
import { trackName } from "../settings/track-names";
import { trackStatus, type TrackEvidence } from "./track-evidence";
import "./release-picker.css";

interface TrackBadgesProps {
  preferences: PlaybackPreferences;
  evidence?: TrackEvidence | undefined;
}

const marks = {
  verified: <Icon name="check" />,
  unverified: "?",
  unavailable: <Icon name="close" />,
  off: "/",
};

export function TrackBadges({ preferences, evidence }: TrackBadgesProps) {
  return (
    <span className="track-badges">
      {(["audio", "subtitles"] as const).map((track) => {
        const status = trackStatus(evidence, track, preferences);
        const name =
          status === "off"
            ? "Subtitles off"
            : [trackName(preferences[track]), track, status].join(" ");
        return (
          <span
            key={track}
            role="img"
            aria-label={name}
            className="track-badge"
            data-status={status}
          >
            <Icon name={track} />
            <span>{marks[status]}</span>
          </span>
        );
      })}
    </span>
  );
}
