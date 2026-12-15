import { useLayoutEffect, useRef } from "react";
import { canAnimate, observeMotion } from "../../../ui/effects/motion-policy";
import type { FinishChoice } from "../types";

const ink = { backgroundColor: "var(--ink)", color: "var(--paper)" };

// A saved choice stays visible, but its impression belongs to this receipt only.
// Re-enabling motion later must not replay it.
export function useVoteMotion(receipt: { previous: FinishChoice } | null) {
  const actions = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!receipt || !actions.current || !canAnimate()) return;
    const effects: Animation[] = [];
    for (const button of actions.current.querySelectorAll("button")) {
      const thumb = button.querySelector(".vote-stamp");
      if (!thumb) continue;
      if (button.getAttribute("aria-pressed") === "true")
        effects.push(
          thumb.animate(
            [
              { transform: "scale(1.18) rotate(-10deg)" },
              { transform: "scale(.92) rotate(2deg)", offset: 0.65 },
              { transform: "none" },
            ],
            { duration: 230, easing: "ease-out" },
          ),
        );
      else if (button.dataset.choice === receipt.previous)
        effects.push(
          thumb.animate(
            [
              { ...ink, transform: "none" },
              { ...ink, transform: "translateY(-14px) rotate(12deg)", opacity: 0.9, offset: 0.48 },
              { ...ink, transform: "translateY(-20px) rotate(18deg)", opacity: 0, offset: 0.68 },
              { transform: "scale(.85)", opacity: 0, offset: 0.69 },
              { transform: "none", opacity: 1 },
            ],
            { duration: 300, easing: "linear" },
          ),
        );
    }
    const cancel = () => {
      for (const effect of effects) effect.cancel();
    };
    const release = observeMotion(cancel);
    void Promise.allSettled(effects.map((effect) => effect.finished)).then(release);
    return cancel;
  }, [receipt]);
  return actions;
}
