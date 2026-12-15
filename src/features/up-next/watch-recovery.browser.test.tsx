import { useState } from "react";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { WatchFeedback } from "../show/components/watch-feedback";
import { makeFeed } from "./feed";
import { Home } from "./Home";
import "../../ui/tokens.css";

function reading(command: "Dismiss" | "Retry", final = false, another = false) {
  let confirm!: (mode?: "receipt only") => void;
  const gate = new Promise<"receipt only" | undefined>((resolve) => {
    confirm = resolve;
  });
  let refresh!: () => void;
  let first = true;
  let navigate!: (away: boolean) => void;
  function Reader() {
    const [seen, setSeen] = useState(false);
    const [away, setAway] = useState(false);
    navigate = setAway;
    refresh = () => {
      setSeen(true);
    };
    if (away) return <button>Library</button>;
    const show = series("Blue Pier", {
      episodes: [
        episode(1, { watched: true }),
        episode(2, { watched: seen }),
        ...(final ? [] : [episode(3)]),
      ],
    });
    const shows = another
      ? [show, series("Star Train", { tmdbId: 8, episodes: [episode(12)] })]
      : [show];
    return (
      <Home
        feed={makeFeed(shows, "2026-01-01", null)}
        save={async (id) => {
          if (command === "Dismiss" || id === 12) return { conflict: true };
          if (first) {
            first = false;
            throw Error("offline");
          }
          if ((await gate) !== "receipt only") refresh();
          return { undoToken: "watch-2", milestone: null };
        }}
        restore={vi.fn()}
      />
    );
  }
  const cleanup = mount(
    <Shell path="/" date="2026-01-01">
      <WatchFeedback>
        <Reader />
      </WatchFeedback>
    </Shell>,
  );
  return {
    cleanup,
    confirm,
    navigate,
    refresh: () => {
      refresh();
    },
  };
}

const watch = (n: number) =>
  page.getByRole("button", { name: new RegExp("Mark Blue Pier .* episode " + String(n)) });

async function recover(
  command: "Dismiss" | "Retry",
  pointer = false,
  navigate?: (away: boolean) => void,
) {
  watch(2).element().focus();
  await userEvent.keyboard("{Enter}");
  const control = page.getByRole("button", { name: command });
  await expect.element(control).toBeEnabled();
  if (navigate) {
    navigate(true);
    await expect.element(page.getByRole("button", { name: "Library" })).toBeEnabled();
    navigate(false);
    await expect.element(watch(2)).toBeEnabled();
  }
  if (pointer) await control.click();
  else {
    control.element().focus();
    await userEvent.keyboard("{Enter}");
  }
  await expect.element(control).not.toBeInTheDocument();
}

it.each([
  ["Dismiss", false],
  ["Retry", false],
  ["Dismiss", true],
  ["Retry", true],
] as const)(
  "returns keyboard %s to the current Watch action, queue remounted %s",
  async (command, remount) => {
    await page.viewport(360, 800);
    const { cleanup, confirm, navigate } = reading(command);
    try {
      await recover(command, false, remount ? navigate : undefined);
      confirm();
      const current = watch(command === "Dismiss" ? 2 : 3);
      await expect.element(current, { timeout: 800 }).toHaveFocus();
      const button = current.element();
      const rect = button.getBoundingClientRect();
      expect(
        button.contains(
          document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
        ),
      ).toBe(true);
    } finally {
      cleanup();
    }
  },
);

it("returns a keyboard Retry to the empty queue when the last show finishes", async () => {
  const { cleanup, confirm } = reading("Retry", true);
  try {
    await recover("Retry");
    confirm();
    await expect
      .element(page.getByRole("heading", { name: "You’re caught up" }), { timeout: 800 })
      .toHaveFocus();
  } finally {
    cleanup();
  }
});

it.each(["pointer", "focus", "scroll", "navigation", "swipe"])(
  "respects %s during a delayed Retry",
  async (mode) => {
    await page.viewport(360, 400);
    const { cleanup, confirm, navigate } = reading("Retry");
    try {
      await recover("Retry", mode === "pointer");
      const elsewhere = page.getByRole("link", { name: "Blue Pier" });
      if (mode === "focus") elsewhere.element().focus();
      if (mode === "scroll") window.scrollBy({ top: 100, behavior: "instant" });
      if (mode === "swipe")
        elsewhere.element().dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            pointerType: "touch",
            isPrimary: true,
          }),
        );
      if (mode === "navigation") {
        navigate(true);
        const library = page.getByRole("button", { name: "Library" });
        await expect.element(library).toBeEnabled();
        library.element().focus();
      }
      const top = window.scrollY;
      if (mode === "scroll") expect(top).toBeGreaterThan(0);
      confirm();
      await expect.element(page.getByRole("button", { name: "Undo" })).toBeEnabled();
      if (mode === "navigation")
        await expect.element(page.getByRole("button", { name: "Library" })).toHaveFocus();
      else await expect.element(watch(3)).not.toHaveFocus();
      if (mode === "focus") await expect.element(elsewhere).toHaveFocus();
      if (mode === "scroll") expect(window.scrollY).toBe(top);
    } finally {
      cleanup();
    }
  },
);

it("waits for a finished show to leave after a Retry receipt before focusing its successor", async () => {
  await page.viewport(360, 800);
  const { cleanup, confirm, refresh } = reading("Retry", true, true);
  try {
    await recover("Retry");
    confirm("receipt only");
    await expect.element(page.getByRole("button", { name: "Undo" })).toBeEnabled();
    refresh();
    await expect
      .element(page.getByRole("link", { name: "Star Train" }), { timeout: 700 })
      .toHaveFocus();
  } finally {
    cleanup();
  }
});

it("keeps the new card when an existing gesture moves the rail during Retry", async () => {
  await page.viewport(360, 800);
  const { cleanup, confirm } = reading("Retry", false, true);
  try {
    await recover("Retry");
    const rail = document.querySelector(".episode-rail");
    if (!rail) throw Error("Missing episode queue");
    const before = rail.scrollLeft;
    rail.scrollTo({ left: before > 0 ? 0 : rail.scrollWidth, behavior: "instant" });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const chosen = rail.scrollLeft;
    expect(Math.abs(chosen - before)).toBeGreaterThan(100);
    confirm();
    await expect.element(page.getByRole("button", { name: "Undo" })).toBeEnabled();
    await new Promise(requestAnimationFrame);
    expect(rail.scrollLeft).toBe(chosen);
    expect(watch(3).element()).not.toHaveFocus();
  } finally {
    cleanup();
  }
});

it("does not reclaim focus after a pointer dismisses another series during Retry", async () => {
  const { cleanup, confirm } = reading("Retry", false, true);
  try {
    await watch(2).click();
    const retry = page.getByRole("button", { name: "Retry" });
    await expect.element(retry).toBeEnabled();
    await page.getByRole("button", { name: /Mark Star Train/ }).click();
    retry.element().focus();
    await userEvent.keyboard("{Enter}");
    await page.getByRole("button", { name: "Dismiss" }).click();
    confirm();
    await expect.element(page.getByRole("button", { name: "Undo" })).toBeEnabled();
    await expect.element(watch(3), { timeout: 750 }).not.toHaveFocus();
  } finally {
    cleanup();
  }
});
