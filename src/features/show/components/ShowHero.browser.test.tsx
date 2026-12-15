import { useState } from "react";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { episode, mount, series } from "./catalog-fixture";
import { ShowHero } from "./ShowHero";

const finger = { bubbles: true, isPrimary: true, pointerType: "touch", pointerId: 5 };
const watch = () => page.getByRole("button", { name: /Next episode.*Mark watched/ });

for (const input of ["Space", "touch", "overlapping pointers"]) {
  it.each(["advance", "correction", "unchanged"])(
    "preserves the watch target across a refresh with " + input + " after %s",
    async (update) => {
      const save = vi.fn<(episodeId: number, revision: number) => void>();
      let refresh!: () => void;
      function Reader() {
        const [revision, set] = useState(1);
        refresh = () => {
          set(2);
        };
        const next = episode(update === "advance" ? revision + 1 : 2, {
          changedAt: update === "correction" ? String(revision) : null,
        });
        return (
          <ShowHero
            show={series("Snowfall", { episodes: [next] })}
            next={next}
            today="2026-12-15"
            pending={false}
            saving={false}
            onWatch={() => {
              save(next.tmdbId, revision);
            }}
          />
        );
      }
      const cleanup = mount(<Reader />);
      try {
        const button = watch().element();
        const mouse = { ...finger, pointerType: "mouse", pointerId: 1 };
        if (input === "Space") {
          button.focus();
          await userEvent.keyboard("{Space>}");
        } else {
          const first = input === "touch" ? finger : mouse;
          button.dispatchEvent(new PointerEvent("pointerdown", first));
        }
        flushSync(refresh);
        if (input === "Space") {
          await userEvent.keyboard("{/Space}");
          await expect.element(watch()).toHaveFocus();
        } else {
          const current = watch().element();
          if (input === "overlapping pointers") {
            current.dispatchEvent(new PointerEvent("pointerdown", finger));
            current.dispatchEvent(new PointerEvent("click", { ...mouse, detail: 1 }));
            expect(save).not.toHaveBeenCalled();
          }
          current.dispatchEvent(new PointerEvent("click", { ...finger, detail: 1 }));
        }
        const refreshed = update === "advance" ? 3 : 2;
        if (input === "overlapping pointers") {
          expect(save).toHaveBeenCalledExactlyOnceWith(refreshed, 2);
        } else if (update === "unchanged") {
          // An identical-looking episode can still carry a newer Undo revision.
          expect(save).toHaveBeenCalledExactlyOnceWith(2, 1);
        } else expect(save).not.toHaveBeenCalled();
        save.mockClear();
        if (input === "Space") await userEvent.keyboard(" ");
        else await watch().click();
        expect(save).toHaveBeenCalledExactlyOnceWith(refreshed, 2);
      } finally {
        cleanup();
      }
    },
  );
}

it("drops cancelled or unrelated pointers and accepts a fresh assistive activation", async () => {
  const save = vi.fn<() => void>();
  const cleanup = mount(
    <ShowHero
      show={series("Snowfall")}
      next={episode(2)}
      today="2026-12-15"
      pending={false}
      saving={false}
      onWatch={save}
    />,
  );
  try {
    const button = watch().element();
    const click = new PointerEvent("click", { ...finger, detail: 1 });
    button.dispatchEvent(new PointerEvent("pointerdown", finger));
    button.dispatchEvent(new PointerEvent("pointercancel", finger));
    button.dispatchEvent(click);
    button.dispatchEvent(new PointerEvent("pointerdown", finger));
    button.dispatchEvent(new PointerEvent("click", { ...finger, pointerId: 1, detail: 1 }));
    button.dispatchEvent(new PointerEvent("pointerdown", finger));
    window.dispatchEvent(new Event("pagehide"));
    button.dispatchEvent(click);
    expect(save).not.toHaveBeenCalled();
    if (!(button instanceof HTMLButtonElement)) throw Error("Missing Watch button");
    button.click();
    expect(save).toHaveBeenCalledOnce();
    await watch().click({ modifiers: ["Shift"] });
    expect(save).toHaveBeenCalledTimes(2);
  } finally {
    cleanup();
  }
});
