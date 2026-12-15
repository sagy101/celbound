import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Shell } from "./shell";
import "./tokens.css";

it.each([390, 1440])(
  "the printed streaks clear the chapter heading without moving its controls at %i",
  async (width) => {
    await page.viewport(width, 844);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      flushSync(() => {
        root.render(
          <Shell path="/library" date="2026-12-14">
            <p>Series</p>
          </Shell>,
        );
      });
      const art = document.querySelector(".chapter-print");
      if (!art) throw Error("Missing chapter plate");
      const strokes = art
        .getAnimations({ subtree: true })
        .find((a) => a instanceof CSSAnimation && a.animationName === "chapter-strokes");
      if (!strokes) throw Error("Missing entry strokes");
      strokes.pause();
      await document.fonts.ready;
      const search = page.getByRole("link", { name: /Search/ }).element();
      const bounds = search.getBoundingClientRect();
      strokes.currentTime = 130;
      expect(Number(getComputedStyle(art, "::after").opacity)).toBeGreaterThan(0);
      expect(
        search.contains(
          document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2),
        ),
      ).toBe(true);
      strokes.finish();
      expect(Number(getComputedStyle(art, "::after").opacity)).toBe(0);
      expect(search.getBoundingClientRect().toJSON()).toEqual(bounds.toJSON());
    } finally {
      root.unmount();
      host.remove();
    }
  },
);
