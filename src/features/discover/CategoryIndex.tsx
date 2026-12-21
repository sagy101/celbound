import { useId, useRef } from "react";
import { Icon } from "../../ui/primitives/icon";
import { ThemeArt } from "./ThemeArt";
import type { Shelf } from "./use-season-shelf";
import "./category-index.css";

export function CategoryIndex({ shelf }: { shelf: Shelf }) {
  const title = useId();
  const sheet = useRef<HTMLDialogElement>(null);
  const { choices, theme, select } = shelf;

  return (
    <>
      <button
        type="button"
        className="category-trigger"
        aria-label="All categories"
        aria-haspopup="dialog"
        title="All categories"
        onClick={() => sheet.current?.showModal()}
      >
        <Icon name="posters" />
      </button>
      <dialog ref={sheet} className="category-index" aria-labelledby={title} data-no-swipe="">
        <header>
          <h3 id={title}>Anime categories</h3>
          <button
            type="button"
            aria-label="Close categories"
            onClick={() => sheet.current?.close()}
          >
            <Icon name="close" />
          </button>
        </header>
        <div className="category-contents">
          {choices.map((choice) => (
            <button
              key={choice}
              type="button"
              className="category-choice"
              data-theme={choice}
              aria-pressed={choice === theme}
              onClick={() => {
                sheet.current?.close();
                if (choice !== theme) select(choice);
              }}
            >
              <ThemeArt theme={choice} />
              <span>{choice}</span>
            </button>
          ))}
        </div>
      </dialog>
    </>
  );
}
