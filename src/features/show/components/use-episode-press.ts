import { useLayoutEffect, useRef, type ButtonHTMLAttributes } from "react";
import { useGestureCancel } from "../../../ui/use-gesture-cancel";
import type { LibraryEpisode, LibraryShow } from "../types";

type Target = LibraryEpisode | LibraryEpisode[];
interface Press {
  button: HTMLButtonElement;
  target: Target;
  submit: () => void;
}

function sameEpisode(row: LibraryEpisode | undefined, original: LibraryEpisode) {
  return (
    row?.tmdbId === original.tmdbId &&
    row.seasonNumber === original.seasonNumber &&
    row.episodeNumber === original.episodeNumber &&
    row.watched === original.watched &&
    row.changedAt === original.changedAt
  );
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
    function stillVisible({ target }: Press) {
      if (!Array.isArray(target)) return visible?.some((row) => sameEpisode(row, target));
      // Adding or withdrawing an episode changes the scope of Mark all.
      return (
        visible?.length === target.length &&
        target.every((episode, index) => sameEpisode(visible[index], episode))
      );
    }
    if (pointer.current && !stillVisible(pointer.current)) pointer.current = null;
    if (space.current && !stillVisible(space.current)) space.current = null;
  }, [visible]);

  return function bind(
    target: Target,
    run: (shift: boolean) => void,
  ): ButtonHTMLAttributes<HTMLButtonElement> {
    function capture(button: HTMLButtonElement, shift: boolean): Press {
      return {
        button,
        target,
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
