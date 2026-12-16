import { useLayoutEffect, useRef } from "react";
import { canAnimate, observeMotion } from "../../ui/effects/motion-policy";
import type { View } from "./dates";

interface Sheet {
  bounds: DOMRect;
  translation: string;
  crease: string;
  dateCenter: number | undefined;
}

function selectedCenter(fold: Element) {
  const rect = fold
    .querySelector("[data-chosen=true] strong, [data-chosen=true] a")
    ?.getBoundingClientRect();
  return rect && rect.top + rect.height / 2;
}

function captureFold(host: HTMLElement | null): Sheet | null {
  const fold = host?.querySelector(".calendar-fold");
  if (!fold) return null;
  const grid = fold.querySelector(".calendar-index");
  const paper = grid ?? fold.querySelector(".calendar-strip");
  return {
    bounds: fold.getBoundingClientRect(),
    translation: paper ? getComputedStyle(paper).translate : "none",
    dateCenter: selectedCenter(fold),
    crease: grid ? getComputedStyle(grid).clipPath : "none",
  };
}

// Arrows can interrupt the fold and even change the number of rows. Continue
// from the visible sheet to the new grid's natural height, independent of ink direction.
function foldSheet(fold: Element, before: Sheet, scale: boolean) {
  const motions: Animation[] = [];
  const { height, top } = fold.getBoundingClientRect();
  // A wrapped Week heading can collapse to one line in Month. Preserve the bottom
  // edge on a view change so it doesn't cut through the chosen date.
  const startHeight = scale ? Math.max(0, before.bounds.bottom - top) : before.bounds.height;
  const timing = { duration: 290, easing: "cubic-bezier(.2,.78,.22,1)" };
  if (startHeight !== height) {
    motions.push(
      fold.animate(
        [
          { height: String(startHeight) + "px", overflow: "clip" },
          { height: String(height) + "px", overflow: "clip" },
        ],
        timing,
      ),
    );
  }
  const grid = fold.querySelector(".calendar-index");
  const paper = grid ?? fold.querySelector(".calendar-strip");
  const center = scale ? selectedCenter(fold) : undefined;
  // A reversal follows the date itself. An arrow continues the current movement
  // while replacing the dates, which may put the selection on another row.
  const origin =
    center !== undefined && before.dateCenter !== undefined
      ? "0 " + String(before.dateCenter - center) + "px"
      : before.translation;
  if (paper && origin !== "none")
    motions.push(paper.animate([{ translate: origin }, { translate: "0 0" }], timing));
  if (!grid) return motions;
  let crease = before.crease;
  const chosen = scale && grid.querySelector("[data-chosen=true]");
  if (chosen) {
    const row = chosen.getBoundingClientRect();
    const sheet = grid.getBoundingClientRect();
    crease =
      "inset(" +
      String(row.top - sheet.top) +
      "px 0 " +
      String(sheet.bottom - row.bottom) +
      "px 0)";
  }
  if (crease !== "none")
    motions.push(grid.animate([{ clipPath: crease }, { clipPath: "inset(0px)" }], timing));
  return motions;
}

// The same seven panels either accordion with the sheet or turn with the arrow.
// One owner cancels both kinds of turn when a new gesture takes over.
function turnPanels(fold: Element, scale: boolean, sign: number) {
  const panels = Array.from(fold.querySelectorAll(".calendar-strip i"));
  if (!scale && sign < 0) panels.reverse();
  return panels.map((panel, index) =>
    scale
      ? panel.animate(
          [
            {
              transform: `perspective(400px) rotateY(${index % 2 === 0 ? "-66" : "66"}deg)`,
              opacity: 0.4,
            },
            { transform: "perspective(400px) rotateY(0deg)" },
          ],
          {
            duration: 180,
            delay: index * 12,
            easing: "cubic-bezier(.16,1,.3,1)",
            fill: "backwards",
          },
        )
      : panel.animate(
          [
            {
              transform: "perspective(240px) rotateY(" + String(-sign * 48) + "deg)",
              filter: "brightness(.6)",
            },
            { transform: "perspective(240px) rotateY(0deg)", filter: "brightness(1)" },
          ],
          { duration: 190, delay: index * 13, fill: "backwards", easing: "ease-out" },
        ),
  );
}

// CSS owns the view selector, Today tab and focused date impression.
function settleControls(host: HTMLElement) {
  for (const control of host.querySelectorAll(
    ".calendar-views, .calendar-return, .calendar-day:focus h3 time",
  )) {
    for (const motion of control.getAnimations({ subtree: true })) {
      if (motion instanceof CSSTransition || motion instanceof CSSAnimation) motion.cancel();
    }
  }
}

// The toolbar stays pinned. One leading edge travels across the date, print and agenda.
// A late issue gets its own reveal without replaying the reader's original arrow press.
export function useCalendarTurn(
  day: string,
  view: View,
  start: string,
  state: "loading" | "failed" | "ready",
) {
  const page = useRef<HTMLDivElement>(null);
  const before = useRef<Sheet | null>(null);
  function prepareFold() {
    before.current = canAnimate() ? captureFold(page.current) : null;
  }
  const previous = useRef({ day, view, start, state });
  useLayoutEffect(() => {
    const snapshot = before.current;
    before.current = null;
    const from = previous.current;
    previous.current = { day, view, start, state };
    const host = page.current;
    if (!host) return;
    if (!canAnimate()) {
      settleControls(host);
      return;
    }
    const scale = view !== from.view;
    const turned = start !== from.start || scale;
    const arrived = state !== from.state;
    if (!turned && !arrived && day === from.day) return;
    const sign = (scale ? view === "week" : day < from.day) ? -1 : 1;
    const motions: Animation[] = [];
    function print(element: Element, amount: number, duration: number) {
      motions.push(
        element.animate(
          [
            { translate: String(sign * amount) + "px 0", opacity: 0.22 },
            { translate: "0px 0", opacity: 1 },
          ],
          { duration, easing: "cubic-bezier(.18,.8,.26,1)" },
        ),
      );
    }
    // Across views the fold itself moves the agenda. Only a period change
    // should also slide the print or dim the reader's current schedule.
    if (day !== from.day) {
      const stamp = host.querySelector(".calendar-pager time");
      if (stamp) print(stamp, 12, 210);
    }
    if (turned && !scale) {
      const title = host.querySelector(".calendar-title");
      if (title) print(title, 15, 240);
    }
    const fold = host.querySelector(".calendar-fold");
    if (fold && snapshot) motions.push(...foldSheet(fold, snapshot, scale));
    if (turned || arrived) {
      if (fold) {
        if (!scale) print(fold, 14, 250);
        motions.push(...turnPanels(fold, scale, sign));
      }
      if (!scale) {
        for (const item of host.querySelectorAll(".calendar-day, .calendar-empty")) {
          if (item.getBoundingClientRect().top > innerHeight) break;
          print(item, 12, 275);
        }
      }
    }
    const settle = () => {
      for (const motion of motions) motion.cancel();
    };
    const stop = observeMotion(() => {
      settle();
      settleControls(host);
    });
    return () => {
      stop();
      settle();
    };
  }, [day, view, start, state]);
  function jumpToDate(date: string) {
    // Settle a still-opening month before measuring a packed day's position.
    const host = page.current;
    const section = host?.querySelector<HTMLElement>("#airing-" + date);
    if (!host || !section) return;
    for (const motion of host.querySelector(".calendar-fold")?.getAnimations() ?? [])
      motion.cancel();
    section.focus({ preventScroll: true });
    // Re-selecting a date can move focus without triggering a new turn.
    if (!canAnimate()) settleControls(host);
    section.scrollIntoView({ block: "start", behavior: "instant" });
  }
  return { page, prepareFold, jumpToDate };
}
