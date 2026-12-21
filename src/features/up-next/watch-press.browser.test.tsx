import { useState } from "react";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { makeFeed } from "./feed";
import { Home } from "./Home";

for (const input of ["touch", "two fingers", "mouse and touch", "Space"]) {
  it.each(["episode", "correction", "membership", "unchanged"])(
    input + " only watches the card held through a refresh · %s",
    async (change) => {
      const save = vi.fn(() => Promise.resolve({ undoToken: null, milestone: null }));
      let refresh!: () => void;
      function Reader() {
        const [fresh, update] = useState(false);
        refresh = () => {
          update(true);
        };
        const show = series("Blue Pier", {
          addedAt: fresh && change === "membership" ? "2026-01-01" : "2020-01-01",
          episodes: [
            episode(2, {
              watched: fresh && change === "episode",
              changedAt: fresh && change === "correction" ? "2026-01-01" : null,
            }),
            episode(3),
          ],
        });
        return (
          <Home
            feed={makeFeed([show], "2026-01-01", null)}
            save={save}
            restore={() => Promise.resolve({ restored: 0, skipped: 0 })}
          />
        );
      }
      const cleanup = mount(<Reader />);
      try {
        const tick = page.getByRole("button", { name: /Mark Blue Pier/ });
        const hybrid = input === "mouse and touch";
        const primary = { bubbles: true, pointerId: 1, pointerType: hybrid ? "mouse" : "touch" };
        if (input === "Space") {
          tick.element().focus();
          await userEvent.keyboard("{Space>}");
        } else {
          tick.element().dispatchEvent(
            new PointerEvent("pointerdown", {
              ...primary,
              isPrimary: true,
            }),
          );
        }
        flushSync(refresh);
        if (input === "two fingers" || hybrid) {
          tick.element().dispatchEvent(
            new PointerEvent("pointerdown", {
              bubbles: true,
              pointerType: "touch",
              isPrimary: hybrid,
              pointerId: 2,
            }),
          );
        }
        if (input === "Space") {
          await userEvent.keyboard("{/Space}");
          await expect.element(tick).toHaveFocus();
        } else {
          tick.element().dispatchEvent(
            new PointerEvent("click", {
              ...primary,
              detail: 1,
            }),
          );
        }
        if (change === "unchanged" && !hybrid) {
          expect(save.mock.calls).toEqual([[2]]);
        } else {
          expect(save).not.toHaveBeenCalled();
          expect(document.querySelector(".print-film")).toBeNull();
          await tick.click();
          expect(save.mock.calls).toEqual([[change === "episode" ? 3 : 2]]);
        }
      } finally {
        cleanup();
      }
    },
  );
}

it.each(["pointermove", "pointerout"])(
  "ignores a drag back onto the watch checkmark after %s and accepts the next click",
  async (step) => {
    const save = vi.fn(() => Promise.resolve({ undoToken: null, milestone: null }));
    const feed = makeFeed([series("Blue Pier")], "2026-01-01", null);
    const cleanup = mount(<Home feed={feed} save={save} restore={vi.fn()} />);
    try {
      const tick = page.getByRole("button", { name: /Mark Blue Pier/ });
      const button = tick.element();
      const pointer = { bubbles: true, pointerId: 1, pointerType: "mouse", isPrimary: true };
      const { x, y, width, height } = button.getBoundingClientRect();
      const start = { ...pointer, clientX: x + width / 2, clientY: y + height / 2 };
      button.dispatchEvent(new PointerEvent("pointerdown", start));
      button.dispatchEvent(
        new PointerEvent(step, {
          ...start,
          buttons: 1,
          clientX: start.clientX + (step === "pointerout" ? 60 : 12),
        }),
      );
      button.dispatchEvent(new PointerEvent("pointermove", start));
      button.dispatchEvent(new PointerEvent("pointerup", start));
      button.dispatchEvent(new PointerEvent("click", { ...start, detail: 1 }));
      expect(save).not.toHaveBeenCalled();
      await tick.click();
      expect(save.mock.calls).toEqual([[2]]);
    } finally {
      cleanup();
    }
  },
);
