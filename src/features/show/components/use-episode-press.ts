import { useLayoutEffect, useRef, type ButtonHTMLAttributes } from "react";
import { useGestureCancel } from "../../../ui/use-gesture-cancel";
import type { LibraryEpisode, LibraryShow } from "../types";

interface Press {
  button: HTMLButtonElement;
  episode: LibraryEpisode;
  submit: () => void;
}

// Keep the route callback from press time so even an identical-looking Undo
// has to pass the original edit revision. Share one listener set per guide.
export function useEpisodePress(
  pending: boolean,
  visible: LibraryEpisode[] | undefined,
  show?: LibraryShow,
) {
  const pointer = useRef<(Press & { id: number }) | null>(null);
  const space = useRef<Press | null>(null);
  function cancel() {
    pointer.current = null;
    space.current = null;
  }
  useGestureCancel(cancel);
  useLayoutEffect(cancel, [pending, show?.tmdbId, show?.addedAt]);

  // Once a reader has seen a different target, even an Undo must not revive the press.
  useLayoutEffect(() => {
    function stillVisible({ episode }: Press) {
      return visible?.some(
        (row) =>
          row.tmdbId === episode.tmdbId &&
          row.seasonNumber === episode.seasonNumber &&
          row.episodeNumber === episode.episodeNumber &&
          row.watched === episode.watched &&
          row.changedAt === episode.changedAt,
      );
    }
    if (pointer.current && !stillVisible(pointer.current)) pointer.current = null;
    if (space.current && !stillVisible(space.current)) space.current = null;
  }, [visible]);

  return function bind(
    episode: LibraryEpisode,
    run: (shift: boolean) => void,
  ): ButtonHTMLAttributes<HTMLButtonElement> {
    function capture(button: HTMLButtonElement, shift: boolean): Press {
      return {
        button,
        episode,
        submit: () => {
          run(shift);
        },
      };
    }

    return {
      onPointerDown(event) {
        if (event.isPrimary)
          pointer.current = {
            ...capture(event.currentTarget, event.shiftKey),
            id: event.pointerId,
          };
      },
      onPointerCancel(event) {
        if (pointer.current?.id === event.pointerId) pointer.current = null;
      },
      onBlur(event) {
        if (space.current?.button === event.currentTarget) space.current = null;
        if (pointer.current?.button === event.currentTarget) pointer.current = null;
      },
      onKeyDown(event) {
        if (event.key === " " && !event.repeat)
          space.current = capture(event.currentTarget, event.shiftKey);
        if (event.key === "Enter" && event.repeat) event.preventDefault();
      },
      onKeyUp(event) {
        if (event.key === " " && space.current?.button !== event.currentTarget) {
          event.preventDefault();
          space.current = null;
        }
      },
      onClick(event) {
        if (!event.detail) {
          const held = space.current;
          space.current = null;
          if (held?.button === event.currentTarget) held.submit();
          else run(event.shiftKey);
          return;
        }
        const held = pointer.current;
        const click = event.nativeEvent;
        if (!held || (click instanceof PointerEvent && click.pointerId !== held.id)) return;
        pointer.current = null;
        if (held.button === event.currentTarget) held.submit();
      },
    };
  };
}
