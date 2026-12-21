import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Icon } from "../../ui/primitives/icon";
import { canAnimate, observeMotion } from "../../ui/effects/motion-policy";
import { CategoryIndex } from "./CategoryIndex";
import { ThemeArt } from "./ThemeArt";
import type { Shelf } from "./use-season-shelf";
import { themes } from "./themes";
import { useSpreadTurn } from "./use-spread-turn";
import "./season-shelf.css";

function Bookmarks({ shelf, panel }: { shelf: Shelf; panel: string }) {
  const { choices, select, theme } = shelf;
  const tabs = useRef<HTMLDivElement>(null);
  const index = choices.indexOf(theme);
  const lineup = choices.join("/");
  const [overflow, setOverflow] = useState(false);

  useLayoutEffect(() => {
    const strip = tabs.current;
    const active = strip?.children.item(index);
    if (!strip || !active) return;
    // Use the full row as the threshold so the index never causes its own overflow.
    const row = strip.parentElement;
    if (!row) return;
    const observer = new ResizeObserver(() => {
      setOverflow(strip.scrollWidth > row.clientWidth);
      const offset = active.getBoundingClientRect().left - strip.getBoundingClientRect().left;
      const distance = offset + (active.clientWidth - strip.clientWidth) / 2;
      strip.scrollBy({ left: distance, behavior: canAnimate() ? "smooth" : "instant" });
    });
    for (const tab of strip.children) observer.observe(tab);
    observer.observe(strip);
    return () => {
      observer.disconnect();
    };
  }, [index, lineup]);

  function navigate(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const count = choices.length;
    const next = new Map([
      ["ArrowLeft", (index + count - 1) % count],
      ["ArrowRight", (index + 1) % count],
      ["Home", 0],
      ["End", count - 1],
    ]).get(e.key);
    if (next === undefined) return;
    e.preventDefault();
    const target = tabs.current?.children.item(next);
    if (target instanceof HTMLButtonElement) {
      target.focus({ preventScroll: true });
      target.click();
    }
  }
  return (
    <div className="category-row">
      <div
        ref={tabs}
        role="tablist"
        aria-label="Anime themes"
        className="season-bookmarks"
        onKeyDown={navigate}
      >
        {choices.map((choice, i) => (
          <button
            key={choice}
            type="button"
            role="tab"
            id={panel + "-" + String(i)}
            aria-selected={choice === theme}
            aria-controls={panel}
            tabIndex={choice === theme ? 0 : -1}
            onClick={() => {
              select(choice);
            }}
          >
            {choice}
          </button>
        ))}
      </div>
      {overflow && <CategoryIndex shelf={shelf} />}
    </div>
  );
}

export function SeasonShelf({ shelf, children }: { shelf: Shelf; children: ReactNode }) {
  const panel = useId();
  const { page, pages, theme, picks, choices, turn } = shelf;
  const tabs = choices.length > 1;
  const paged = pages > 1;
  const frame = useRef<HTMLDivElement>(null);
  const prior = useRef({ theme, page });
  const direction = useRef(0);
  function rotate(step: number) {
    direction.current = step;
    turn(step);
  }

  const surface = useSpreadTurn(
    theme + String(page) + "/" + picks.map((p) => p.id).join(","),
    rotate,
  );

  // Animate the printed sheet, keeping all controls live during a second turn.
  useLayoutEffect(() => {
    const previous = prior.current;
    prior.current = { theme, page };
    const step =
      theme === previous.theme
        ? direction.current || Math.sign(page - previous.page)
        : Math.sign(themes.indexOf(theme) - themes.indexOf(previous.theme));
    direction.current = 0;
    const sheet = frame.current;
    if (!sheet || !step || !canAnimate()) return;
    const reveals = Array.from(sheet.querySelectorAll(".discover-plate"), (art) =>
      art.animate(
        [
          {
            transform: "perspective(900px) rotateY(" + String(-step * 9) + "deg)",
            translate: String(step * 18) + "px",
            clipPath: step > 0 ? "inset(0 20% 0 0)" : "inset(0 0 0 20%)",
          },
          { transform: "none", translate: "0px", clipPath: "inset(0)" },
        ],
        { duration: 240, easing: "cubic-bezier(.17,.8,.23,1)" },
      ),
    );
    const stop = () => {
      for (const reveal of reveals) reveal.cancel();
    };
    const release = observeMotion(stop);
    return () => {
      stop();
      release();
    };
  }, [theme, page]);

  // Keep the grid mounted when a dismissal removes the last theme control.
  return (
    <div className="season-shelf" data-theme={theme}>
      {tabs && <Bookmarks shelf={shelf} panel={panel} />}
      <div
        id={panel}
        role={tabs ? "tabpanel" : undefined}
        aria-labelledby={tabs ? panel + "-" + String(choices.indexOf(theme)) : undefined}
      >
        {(tabs || paged) && (
          <div className="season-mast" data-no-swipe="" {...(paged ? surface : {})}>
            <div className="season-label" aria-live="polite" aria-atomic="true">
              <b>{theme}</b>
              {paged ? (
                <span key={page}>
                  <strong>{page}</strong> / {pages}
                </span>
              ) : (
                <span>{picks.length === 1 ? "1 pick" : String(picks.length) + " picks"}</span>
              )}
            </div>
            {paged && (
              <>
                <button
                  type="button"
                  aria-label="Previous spread"
                  onClick={() => {
                    rotate(-1);
                  }}
                >
                  <Icon name="previous" />
                </button>
                <button
                  type="button"
                  aria-label="Next spread"
                  onClick={() => {
                    rotate(1);
                  }}
                >
                  <Icon name="next" />
                </button>
              </>
            )}
            <div className="season-print">
              <ThemeArt theme={theme} />
            </div>
          </div>
        )}
        <div ref={frame}>{children}</div>
      </div>
    </div>
  );
}
