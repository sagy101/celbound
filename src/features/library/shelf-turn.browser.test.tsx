import { flushSync } from "react-dom";
import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount, series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

const frame = () => new Promise(requestAnimationFrame);

it.each([
  [360, "scroll"],
  [360, "focus"],
  [360, "jump"],
  [360, "bottom"],
  [800, "End"],
  [800, "Find"],
] as const)(
  "turns a deep book before formatting distant episodes at %i with %s",
  async (width, action) => {
    await page.viewport(width, 800);
    const shows = Array.from({ length: 465 }, (_, i) => {
      const show = series(
        "Winter Express " +
          String(i).padStart(3, "0") +
          (i % 11 === 3 ? " and a long walk through the snowy city" : ""),
        { tmdbId: i + 1 },
      );
      return {
        show,
        facts: showFacts(show, "2026-12-15"),
        spine: {
          watch: { id: i + 1, season: 1, episode: 2 },
          unwatch: { id: i + 300, season: 1, episode: 1 },
        },
      };
    });
    const actions = {
      save: () => Promise.resolve({ undoToken: null, milestone: null }),
      restore: () => Promise.resolve({ restored: 0, skipped: 0 }),
    };
    const scale = document.documentElement.style.fontSize;
    const enlarged = action === "focus" || action === "jump" || action === "bottom";
    if (enlarged) document.documentElement.style.fontSize = "200%";
    const cleanup = mount(
      <Shell path="/library" date="2026-12-15">
        <Library shows={shows} actions={actions} />
      </Shell>,
    );
    function turn(name: string) {
      const control = page.getByRole("button", { name, exact: true }).element();
      if (!(control instanceof HTMLButtonElement)) throw Error("Expected layout switch");
      control.focus({ preventScroll: true });
      flushSync(() => {
        control.click();
      });
    }
    try {
      await document.fonts.ready;
      const book = page.getByRole("link", { name: /Winter Express 209/ }).element();
      window.scrollBy(0, book.getBoundingClientRect().top - 188);
      await frame();
      const before = book.getBoundingClientRect();
      turn("Spines");
      await frame();
      const buttons = document.querySelectorAll("[data-watch]");
      expect(buttons).toHaveLength(shows.length);
      const watch = buttons[209];
      if (!watch) throw Error("Missing episode action");
      const target = watch.getBoundingClientRect();
      const hit = () =>
        watch.contains(
          document.elementFromPoint(target.left + target.width / 2, target.top + target.height / 2),
        );
      if (!enlarged) expect(hit()).toBe(true);
      expect(buttons[464]?.checkVisibility({ contentVisibilityAuto: true })).toBe(false);
      if (action === "bottom") {
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
        for (let i = 0; i < 16; i++) await frame();
        expect(
          Math.abs(document.documentElement.scrollHeight - innerHeight - scrollY),
        ).toBeLessThanOrEqual(1);
        return;
      }
      if (action === "jump") {
        window.scrollBy({ top: 20000, behavior: "instant" });
        await frame();
        const volume = document.elementFromPoint(90, 260)?.closest("[data-volume]");
        if (!volume) throw Error("No book after the jump");
        const at = volume.getBoundingClientRect().top;
        for (let i = 0; i < 16; i++) await frame();
        expect(Math.abs(volume.getBoundingClientRect().top - at)).toBeLessThanOrEqual(1);
        return;
      }
      if (action === "focus") {
        const last = buttons[464]?.parentElement?.querySelector("a");
        if (!last) throw Error("Missing last title");
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        last.focus();
        await frame();
        expect(last).toHaveFocus();
        expect(last.getBoundingClientRect().bottom).toBeLessThan(innerHeight);
        return;
      }
      if (action === "End" || action === "Find") {
        const key = action === "Find" ? { key: "f", ctrlKey: true } : { key: "End" };
        document.dispatchEvent(new KeyboardEvent("keydown", { ...key, bubbles: true }));
        const end = document.documentElement.scrollHeight;
        window.scrollTo(0, end);
        for (let i = 0; i < 12; i++) await frame();
        expect(Math.abs(document.documentElement.scrollHeight - end)).toBeLessThanOrEqual(1);
        expect(buttons[464]?.getBoundingClientRect().bottom).toBeLessThan(innerHeight);
        return;
      }
      window.scrollBy(0, 20);
      for (
        let i = 0;
        i < 24 && !buttons[464]?.checkVisibility({ contentVisibilityAuto: true });
        i++
      ) {
        await frame();
      }
      const after = watch.getBoundingClientRect();
      expect(Math.abs(after.top - target.top + 20)).toBeLessThanOrEqual(1);
      expect(after.left).toBe(target.left);
      expect(hit()).toBe(true);
      expect(buttons[464]?.checkVisibility({ contentVisibilityAuto: true })).toBe(true);
      window.scrollBy(0, -20);
      turn("Posters");
      await frame();
      await frame();
      await frame();
      expect(book.getBoundingClientRect().left).toBe(before.left);
      expect(Math.abs(book.getBoundingClientRect().top - before.top)).toBeLessThanOrEqual(1);
    } finally {
      document.documentElement.style.fontSize = scale;
      cleanup();
      window.scrollTo(0, 0);
    }
  },
);
