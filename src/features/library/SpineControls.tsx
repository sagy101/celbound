import type { SpineTarget } from "../show/library-views";
import { episodeCode } from "../show/components/show-print";
import { Icon } from "../../ui/primitives/icon";

interface Props {
  target: SpineTarget;
  name: string;
  watched: boolean;
  pending: boolean;
  showId: number;
  mark: (
    showId: number,
    name: string,
    episode: SpineTarget,
    watched: boolean,
    button?: HTMLButtonElement,
  ) => Promise<void>;
}
export function SpineControl({ target, name, watched, pending, mark, showId }: Props) {
  const code = episodeCode(target.season, target.episode);
  // A held press or swipe must also cancel when the same episode was corrected.
  const action = JSON.stringify([target.id, target.season, target.episode, target.version]);
  return (
    <button
      type="button"
      data-watch={watched ? action : undefined}
      data-unwatch={watched ? undefined : action}
      aria-label={(watched ? "Watch " : "Unwatch ") + code + " · " + name}
      disabled={pending}
      onClick={(event) => {
        const button =
          event.detail === 0 && event.currentTarget === document.activeElement
            ? event.currentTarget
            : undefined;
        void mark(showId, name, target, watched, button);
      }}
    >
      <span>
        <Icon name={watched ? "check" : "dismiss"} />
        {watched ? "Watch" : "Unwatch"}
      </span>{" "}
      <b>{code}</b>
    </button>
  );
}
