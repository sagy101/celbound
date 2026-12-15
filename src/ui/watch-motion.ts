const canMove = () => matchMedia("(prefers-reduced-motion: no-preference)").matches;
export function stopWatch(root: Element) {
  root.getAnimations({ subtree: true }).forEach((animation) => {
    if (animation.id.startsWith("watch-")) animation.cancel();
  });
  root.querySelectorAll("[data-watch-out]").forEach((el) => {
    el.remove();
  });
}

// Supply only an inert text copy. Position its wrapper and clip both titles in the same slot.
export function rollWatch(copy: Element, forward: boolean, title?: Node) {
  if (!canMove()) return;
  if (title instanceof HTMLElement) {
    // Only the new episode is actionable or announced. The outgoing print is inert.
    title.setAttribute("aria-hidden", "true");
    title.dataset.watchOut = "";
    copy.after(title);
    const exit = title.animate(
      [{ translate: "0 0" }, { translate: forward ? "0 -100%" : "0 100%", opacity: 0 }],
      { id: "watch-out", duration: 230, easing, fill: "forwards" },
    );
    exit.oncancel = exit.onfinish = () => {
      title.remove();
    };
  }

  const distance = title ? "100%" : "12px";
  copy.animate(
    [
      { translate: forward ? "0 " + distance : "0 -" + distance, opacity: 0.45 },
      { translate: "0 0", opacity: 1 },
    ],
    { id: "watch-roll", duration: 285, easing },
  );
}

const easing = "cubic-bezier(.18,.76,.28,1)";
export function stampWatch(tick: Element, forward: boolean, undo = false) {
  if (!canMove()) return;
  const path = tick.querySelector("path");
  path?.animate(
    [
      { strokeDasharray: "24", strokeDashoffset: forward ? 24 : 0, strokeWidth: 3.5 },
      { strokeDasharray: "24", strokeDashoffset: forward ? 0 : 24, strokeWidth: 3 },
    ],
    { id: "watch-ink", duration: 215, easing },
  );
  if (forward && !undo)
    tick.animate(
      [
        {
          backgroundColor: "var(--vermilion)",
          color: "var(--white)",
          boxShadow: "0 0 0 4px var(--vermilion)",
        },
        {
          backgroundColor: "var(--vermilion)",
          color: "var(--white)",
          boxShadow: "0 0 0 0 transparent",
          offset: 0.45,
        },
        {},
      ],
      { id: "watch-press", duration: 285, easing: "ease-out" },
    );
  tick.querySelector("svg")?.animate(
    forward
      ? [
          { scale: 1.7, rotate: "-22deg" },
          { scale: 0.88, rotate: "-7deg", offset: 0.5 },
          { scale: 1, rotate: "0deg" },
        ]
      : [
          { opacity: 1, transform: "none" },
          { opacity: 0, transform: "scale(.8)" },
        ],
    { id: forward ? "watch-strike" : "watch-lift", duration: 240, easing },
  );
}

export function fillWatch(progress: Element, from: number, to: number) {
  if (!canMove() || from === to) return;
  progress.animate(
    [{ transform: `scaleX(${String(from)})` }, { transform: `scaleX(${String(to)})` }],
    { id: "watch-fill", duration: 320, easing },
  );
}
