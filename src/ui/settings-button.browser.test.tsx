import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { Shell } from "./shell";
import "./tokens.css";

it.each([
  [360, 800],
  [800, 360],
  [1280, 800],
] as const)(
  "keeps Settings beside Search at %i × %i without shrinking the controls",
  async (width, height) => {
    await page.viewport(width, height);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const original = document.documentElement.style.fontSize;
    const open = vi.fn();
    try {
      flushSync(() => {
        root.render(
          <Shell path="/calendar" date="2026-12-15" openSettings={open}>
            Page
          </Shell>,
        );
      });
      await document.fonts.ready;
      const button = page.getByRole("button", { name: "Settings" });
      const search = page.getByRole("link", { name: "Search" });
      for (const scale of [1, 1.25, 1.5, 1.75, 2]) {
        document.documentElement.style.fontSize = String(100 * scale) + "%";
        const a = button.element().getBoundingClientRect(),
          b = search.element().getBoundingClientRect();
        expect(a.right).toBeLessThanOrEqual(b.left - 6);
        expect(b.right).toBeLessThanOrEqual(width - 8);
        for (const rect of [a, b]) {
          expect(rect.width).toBeGreaterThanOrEqual(44);
          expect(rect.height).toBeGreaterThanOrEqual(44);
        }
        const title = page
          .getByRole("heading", { name: "Calendar" })
          .element()
          .getBoundingClientRect();
        expect(title.right <= a.left || title.bottom <= a.top).toBe(true);
      }
      await button.click();
      expect(open).toHaveBeenCalledOnce();
      expect(page.getByRole("navigation").getByRole("link").elements()).toHaveLength(4);
    } finally {
      root.unmount();
      host.remove();
      document.documentElement.style.fontSize = original;
    }
  },
);
