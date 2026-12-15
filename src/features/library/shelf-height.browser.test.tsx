import { flushSync } from "react-dom";
import { useState } from "react";
import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount, series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

const frame = () => new Promise(requestAnimationFrame);
const date = "2026-12-15";

function Collection() {
  const [expanded, setExpanded] = useState(false);
  const [shows, setShows] = useState(() =>
    Array.from({ length: 192 }, (_, i) => {
      const show = series(
        "Snow " + String(i).padStart(3, "0") + (i % 3 ? "" : " on the way to the mountain station"),
        { tmdbId: i + 1 },
      );
      return {
        show,
        facts: showFacts(show, date),
        spine: {
          unwatch: null,
          watch: { id: i + 1, season: 1, episode: 2, version: { addedAt: date, changedAt: null } },
        },
      };
    }),
  );
  return (
    <Shell path="/library" date={date}>
      <button
        type="button"
        aria-pressed={expanded}
        onClick={() => {
          setExpanded(true);
        }}
      >
        Larger text
      </button>
      <Library
        shows={shows}
        actions={{
          save: () => {
            setShows(
              shows.map((entry, i) =>
                i < 60
                  ? {
                      ...entry,
                      show: {
                        ...entry.show,
                        name: entry.show.name + " in a village behind the distant snow fields",
                      },
                    }
                  : entry,
              ),
            );
            return Promise.resolve({ undoToken: null, milestone: null });
          },
          restore: () => Promise.resolve({ restored: 0, skipped: 0 }),
        }}
      />
    </Shell>
  );
}

function turn(name: string) {
  const button = page.getByRole("button", { name, exact: true }).element();
  if (!(button instanceof HTMLButtonElement)) throw Error("Missing layout selector");
  button.focus({ preventScroll: true });
  flushSync(() => {
    button.click();
  });
}

it.each([
  "font",
  "focus",
  "width",
  "refresh",
  "repeat",
  "slight",
  "narrow",
  "immediate",
  "revisit",
  "external",
])("keeps the measured shelf aligned through %s", async (change) => {
  await page.viewport(360, 800);
  const previous = document.documentElement.style.fontSize;
  const cleanup = mount(<Collection />);
  try {
    await document.fonts.ready;
    const earlier = page.getByRole("link", { name: /Snow 000/ }).element();
    const book = page.getByRole("link", { name: /Snow 160/ }).element();
    window.scrollBy({ top: book.getBoundingClientRect().top - 188, behavior: "instant" });
    await frame();
    const posters = book.getBoundingClientRect();
    turn("Spines");
    await frame();
    const watch = page.getByRole("button", { name: /Watch S01E02 · Snow 160/ }).element();
    const spines = watch.getBoundingClientRect();
    const spineOffset = scrollY;
    turn("Posters");
    await frame();
    if (change === "revisit") {
      const middle = page.getByRole("link", { name: /Snow 030/ }).element();
      for (const title of [middle, book]) {
        window.scrollBy({ top: title.getBoundingClientRect().top - 188, behavior: "instant" });
        await frame();
        await frame();
      }
      expect(middle.checkVisibility({ contentVisibilityAuto: true })).toBe(true);
    }
    expect(book.getBoundingClientRect().left).toBe(posters.left);
    expect(Math.abs(book.getBoundingClientRect().top - posters.top)).toBeLessThanOrEqual(1);
    turn("Spines");
    await frame();
    await frame();
    const again = page.getByRole("button", { name: /Watch S01E02 · Snow 160/ }).element();
    expect(
      again.contains(
        document.elementFromPoint(spines.left + spines.width / 2, spines.top + spines.height / 2),
      ),
    ).toBe(true);
    const skipped = () => !earlier.checkVisibility({ contentVisibilityAuto: true });
    if (change === "revisit") {
      expect(Math.abs(scrollY - spineOffset)).toBeLessThanOrEqual(1);
      return;
    }
    if (change === "repeat") {
      expect(skipped()).toBe(true);
      window.scrollTo({ top: 0, behavior: "instant" });
      await frame();
      await frame();
      expect(skipped()).toBe(false);
      return;
    }
    if (change === "external") {
      const settings = page.getByRole("button", { name: "Larger text" }).element();
      if (!(settings instanceof HTMLButtonElement)) throw Error("Missing text settings");
      settings.focus({ preventScroll: true });
      flushSync(() => {
        settings.click();
      });
      document.documentElement.style.fontSize = "125%";
      await frame();
      await frame();
      expect(document.activeElement).toBe(settings);
      expect(skipped()).toBe(false);
      return;
    }
    if (change === "focus" && again instanceof HTMLButtonElement)
      again.focus({ preventScroll: true });
    if (change === "font" || change === "focus") document.documentElement.style.fontSize = "200%";
    if (change === "width") await page.viewport(800, 360);
    if (change === "narrow") {
      const shelf = book.closest("ul");
      if (!shelf) throw Error("Missing shelf");
      shelf.style.width = "270px";
    }
    if (change === "slight" || change === "immediate")
      document.documentElement.style.fontSize = "110%";
    if (change === "immediate") {
      turn("Posters");
      await frame();
      await frame();
      expect(skipped()).toBe(false);
      return;
    }
    if (change === "refresh" && again instanceof HTMLButtonElement) again.click();
    await frame();
    await frame();
    if (["font", "focus", "narrow", "slight"].includes(change)) {
      const target = change === "focus" ? again : book.querySelector("h3");
      if (!target) throw Error("Missing title");
      const box = target.getBoundingClientRect();
      expect(
        target.contains(
          document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
        ),
      ).toBe(true);
    }
    expect(skipped()).toBe(false);
    if (change === "font") {
      window.scrollBy({ top: book.getBoundingClientRect().top - 215, behavior: "instant" });
      await frame();
    }
    turn("Posters");
    await frame();
    await frame();
    expect(skipped()).toBe(false);
    if (change === "font")
      expect(Math.abs(book.getBoundingClientRect().top - 215)).toBeLessThanOrEqual(1);
  } finally {
    document.documentElement.style.fontSize = previous;
    cleanup();
    window.scrollTo(0, 0);
  }
});
