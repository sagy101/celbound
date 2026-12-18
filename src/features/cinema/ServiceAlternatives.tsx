import { useEffect, useMemo } from "react";
import type { PlaybackTarget } from "../../lib/cinema";
import { CloseButton } from "../../ui/primitives/button";
import { useDialogPress } from "../../ui/use-dialog-press";
import { useViewing } from "../settings/viewing";
import { episodeCode } from "../show/components/show-print";
import { whereToWatch, whereToWatchSeason } from "../streaming/commands";
import { ProgressCheck } from "../streaming/ViewingProgress";
import { Availability } from "../streaming/WhereToWatch";
import { useFrame } from "./player/use-frame";

export function ServiceAlternatives({
  target,
  trigger,
  onClose,
}: {
  target: PlaybackTarget;
  trigger: HTMLElement;
  onClose: () => void;
}) {
  const { setDirectoryOpen } = useViewing();
  useEffect(() => {
    setDirectoryOpen?.(true);
    return () => setDirectoryOpen?.(false);
  }, [setDirectoryOpen]);
  const { dialog, close } = useFrame(trigger);
  const { showId: id, season, episode } = target;
  const choice = useMemo(
    () => ({
      id: target.episodeId,
      number: target.episode,
      addedAt: target.addedAt,
    }),
    [target],
  );
  const title = "Where to watch " + episodeCode(season, episode);
  function dismiss() {
    close(onClose);
  }
  return (
    <dialog
      {...useDialogPress()}
      ref={dialog}
      className="watch-listings"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <header>
        <CloseButton onClick={dismiss} />
        <h2>{title}</h2>
      </header>
      <ProgressCheck id={id} title={title} season={season} choice={choice}>
        {(confirmed) => (
          <Availability
            id={id}
            season={season}
            target={confirmed}
            open
            load={(id) => whereToWatchSeason({ id, season })}
            fallback={whereToWatch}
          />
        )}
      </ProgressCheck>
    </dialog>
  );
}
