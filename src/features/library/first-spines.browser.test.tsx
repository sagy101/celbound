import { swipeAtScale, zoomGestures } from "../../tests/swipe-zoom";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import { page } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount, series } from "../show/components/catalog-fixture";
import { Library } from "./Library";
import { LibraryCard } from "./LibraryCard";
import "../../ui/tokens.css";

const frame = () => new Promise(requestAnimationFrame);
const target = (episode: number) => ({
  id: episode,
  season: episode > 999 ? 2024 : 1,
  episode,
  version: { addedAt: "2025", changedAt: null },
});
const books = Array.from({ length: 192 }, (_, i) => {
  const suffix = i % 3 === 1 ? " · Six trains from the sea to the moon" : "";
  const name = "Rail " + String(i).padStart(3, "0") + suffix;
  const total = i % 4 === 0 ? 0 : i % 7 === 0 ? 1001 : i + 2;
  const watched = i % 4 === 1 ? 0 : i % 4 === 2 ? total : Math.max(total - 1, 0);
  return {
    show: series(name, {
      tmdbId: i + 1,
      status: !watched ? "plan" : watched < total ? "watching" : "completed",
    }),
    facts: { watched, total, nextAir: null, progress: total ? watched / total : 0 },
    spine: {
      watch: watched < total ? target(watched + 1) : null,
      unwatch: watched ? target(watched) : null,
    },
  };
});

async function turn(scale: string) {
  await page.viewport(360, 800);
  const root = document.documentElement;
  const previous = root.style.fontSize;
  root.style.fontSize = scale;
  const save = vi.fn(() => Promise.resolve({ undoToken: null, milestone: null }));
  const restore = () => Promise.reject(Error("Unexpected undo"));
  const cleanup = mount(
    <Shell path="/library" date="2026-12-15">
      <Library shows={books} actions={{ save, restore }} />
    </Shell>,
  );
  onTestFinished(() => {
    cleanup();
    root.style.fontSize = previous;
    window.scrollTo(0, 0);
  });
  await page.getByLabelText("Show status").selectOptions("all");
  await frame();
  await document.fonts.ready;
  const first = page.getByRole("heading", { name: "Rail 000" }).element();
  const selected = page.getByRole("link", { name: /Rail 156/ }).element();
  window.scrollBy({ top: selected.getBoundingClientRect().top - 210, behavior: "instant" });
  await frame();
  const control = page.getByRole("button", { name: "Spines" }).element();
  if (!(control instanceof HTMLButtonElement)) throw Error("Missing layout control");
  control.focus({ preventScroll: true });
  flushSync(() => {
    control.click();
  });
  await frame();
  return { first, selected, save, control };
}

it.each(["100%", "125%", "200%"])(
  "turns to the first mixed Spines page before distant titles without moving any book at %s",
  async (scale) => {
    const { first, selected, control } = await turn(scale);
    expect(selected).toHaveAttribute("aria-current", "location");
    expect(control).toHaveFocus();
    expect(first.checkVisibility({ contentVisibilityAuto: true })).toBe(false);
    const positions = () =>
      [...document.querySelectorAll("[data-volume]")].map((row) => row.getBoundingClientRect().top);
    const before = positions();
    for (let i = 0; i < 9; i++) await frame();
    expect(first.checkVisibility({ contentVisibilityAuto: true })).toBe(true);
    expect(positions()).toEqual(before);
    expect(control).toHaveFocus();
    expect(document.querySelectorAll("[data-volume] h3")).toHaveLength(books.length);
  },
);

it("bounds temporary side buttons by action combinations even with unique episode codes", async () => {
  let temporary = 0;
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      for (const node of change.removedNodes) {
        if (node instanceof HTMLElement && node.inert)
          temporary += node.querySelectorAll("button").length;
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  onTestFinished(() => {
    observer.disconnect();
  });
  await turn("100%");
  // Watch, Unwatch and the pair each need at most one sample.
  expect(temporary).toBeLessThanOrEqual(4);
  expect(page.getByRole("button", { name: /Watch S01E161 · Rail 159/ }).element()).toBeVisible();
});

it.each(["normal", "fallback"])(
  "keeps the bookmark still when extra spacing wraps controls with %s fonts",
  async (font) => {
    const style = document.createElement("style");
    style.textContent = `* { letter-spacing: .12em !important; word-spacing: .16em !important;
      line-height: 1.5 !important; ${font === "fallback" ? "font-family: sans-serif !important" : ""} }`;
    document.head.append(style);
    onTestFinished(() => {
      style.remove();
    });
    const { selected } = await turn("200%");
    const before = selected.getBoundingClientRect().top;
    for (let i = 0; i < 9; i++) await frame();
    expect(selected.getBoundingClientRect().top).toBe(before);
  },
);

it("accepts a Watch swipe beside the bookmark on the first frame", async () => {
  const { save } = await turn("100%");
  const link = page.getByRole("link", { name: /Rail 159/ }).element();
  const y = link.getBoundingClientRect().top + 30;
  expect(link.contains(document.elementFromPoint(90, y))).toBe(true);
  function drag(type: string, x: number) {
    const point = new Touch({ target: link, identifier: 1, clientX: x, clientY: y });
    link.dispatchEvent(
      new TouchEvent(type, {
        bubbles: true,
        cancelable: true,
        touches: type === "touchend" ? [] : [point],
        changedTouches: [point],
      }),
    );
  }
  drag("touchstart", 90);
  drag("touchmove", 195);
  drag("touchend", 195);
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ showId: 160, episodeId: 161, watched: true }),
  );
  await frame();
});

it("refreshes the same book's jacket, progress, bookmark and episode independently", () => {
  // Detached lazy images let the browser inspect both source updates without fetching covers.
  const shelf = document.createElement("ul");
  const root = createRoot(shelf);
  onTestFinished(() => {
    root.unmount();
  });
  const mark = vi.fn(() => Promise.resolve());
  const station = series("Rain Station", { posterPath: "/rain.webp" });
  const next = {
    ...station,
    name: "Wind Station",
    status: "completed" as const,
    posterPath: "/wind.webp",
  };
  const initial = { watched: 1, total: 2, progress: 0.5, nextAir: null };
  function draw(show: typeof station, facts: typeof initial, episode: number, marked: boolean) {
    flushSync(() => {
      root.render(
        <LibraryCard
          show={show}
          facts={facts}
          marked={marked}
          spine={{ watch: target(episode), unwatch: null }}
          mark={mark}
          editable
          busy={false}
        />,
      );
    });
  }
  draw(station, initial, 2, false);
  expect(shelf.querySelector("img")?.src).toMatch(/rain.webp$/);
  draw(next, initial, 2, false);
  expect(shelf.querySelector("img")?.src).toMatch(/wind.webp$/);
  expect(shelf.querySelector("a")?.textContent).toContain("CompletedWind Station");
  const finished = { ...initial, watched: 2, progress: 1 };
  draw(next, finished, 2, false);
  expect(shelf.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("100");
  draw(next, finished, 3, true);
  expect(shelf.querySelector("a")?.getAttribute("aria-current")).toBe("location");
  const watch = shelf.querySelector("button");
  expect(watch?.getAttribute("aria-label")).toBe("Watch S01E03 · Wind Station");
  watch?.click();
  expect(mark).toHaveBeenCalledExactlyOnceWith(7, "Wind Station", target(3), true, undefined);
});

it.each(zoomGestures)("respects $name on a spine swipe", async (gesture) => {
  const { save } = await turn("100%");
  const link = page.getByRole("link", { name: /Rail 159/ }).element();
  const y = link.getBoundingClientRect().top + 30;
  swipeAtScale(link, 90, 195, y, gesture);
  if (gesture.allowed)
    expect(save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ showId: 160, episodeId: 161, watched: true }),
    );
  else {
    swipeAtScale(link, 195, 90, y, gesture);
    expect(save).not.toHaveBeenCalled();
  }
});
