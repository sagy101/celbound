import { restoreStoryFocus } from "../screening/restore-story-focus";
import { useId, type KeyboardEvent } from "react";
import { Icon } from "../../ui/primitives/icon";

interface Binding {
  id: string;
  title: string;
  stock: string | undefined;
}
export interface Guide {
  previous?: Binding | undefined;
  next?: Binding | undefined;
  index: number;
  total: number;
  turn: (index: number, trusted: boolean) => void;
}

export function guideKeys({ index, total, turn }: Guide) {
  return (event: KeyboardEvent<HTMLDialogElement>) => {
    const target = event.target;
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.metaKey ||
      !(target instanceof HTMLElement) ||
      !target.closest(".story-header")
    )
      return;
    if (event.key === "Enter" && event.repeat) event.preventDefault();
    const keys = new Map([
      ["ArrowLeft", index - 1],
      ["ArrowRight", index + 1],
      ["Home", 0],
      ["End", total - 1],
    ]);
    const destination = keys.get(event.key);
    if (destination === undefined) return;
    event.preventDefault();
    if (!event.repeat) turn(destination, event.isTrusted);
  };
}

export function StoryGuide({
  index,
  total,
  turn,
  title,
  previous,
  next,
}: Guide & { title: string }) {
  const position = useId();
  const count = String(total).padStart(2, "0");
  return (
    <div ref={restoreStoryFocus} className="story-guide" role="group" aria-label="Browse stories">
      <button
        id={previous?.id}
        className="story-previous"
        type="button"
        aria-label="Previous story"
        aria-describedby={previous ? position + " " + previous.id + "-title" : position}
        aria-keyshortcuts="ArrowLeft"
        aria-disabled={index === 0}
        onClick={(event) => {
          turn(index - 1, event.isTrusted);
        }}
      >
        <Icon name="previous" />
      </button>
      <span
        id={position}
        role="status"
        aria-label={title + ", story " + String(index + 1) + " of " + String(total)}
      >
        <b style={{ inlineSize: String(count.length) + "ch" }}>
          {String(index + 1).padStart(2, "0")}
        </b>{" "}
        / {count}
      </span>
      <button
        id={next?.id}
        className="story-next"
        type="button"
        aria-label="Next story"
        aria-describedby={next ? position + " " + next.id + "-title" : position}
        aria-keyshortcuts="ArrowRight"
        aria-disabled={index === total - 1}
        onClick={(event) => {
          turn(index + 1, event.isTrusted);
        }}
      >
        <Icon name="next" />
      </button>
    </div>
  );
}
