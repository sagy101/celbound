import type { PlaybackTarget } from "../../../lib/cinema";
import { episodeCode } from "../../show/components/show-print";
import type { CinemaAccess } from "../context";
import { PlaybackStrip } from "./PlaybackStrip";

export function episodePlay(
  cinema: CinemaAccess,
  target: PlaybackTarget,
  disabled: boolean,
  options: { showName?: string; replay?: boolean; pinSeason?: () => void } = {},
) {
  if (target.season <= 0 || target.episode <= 0) return null;
  const state = cinema.episode(target);
  if (!state) return null;
  const code = episodeCode(target.season, target.episode);
  return (
    <PlaybackStrip
      key={JSON.stringify(target)}
      code={options.showName ? options.showName + " · " + code : code}
      progress={state.progress}
      lookup={!state.ready}
      compact={!!options.pinSeason}
      replay={!!options.replay}
      disabled={disabled}
      onOpen={(trigger) => {
        options.pinSeason?.();
        cinema.open(target, trigger);
      }}
    />
  );
}
