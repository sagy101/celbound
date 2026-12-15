import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "./shell";
import { UndoToast } from "./episodes";
import "./tokens.css";

it.each([
  [320, 568],
  [320, 680],
  [390, 844],
  [568, 320],
] as const)(
  "keeps full destination names, artwork and Undo separate with enlarged text at %i px",
  async (width, height) => {
    await page.viewport(width, height);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const previous = document.documentElement.style.fontSize;
    try {
      flushSync(() => {
        root.render(
          <Shell path="/library" date="2026-12-14">
            <div style={{ height: "140vh" }} />
            <button>Last item</button>
            <UndoToast message="Saved" onUndo={vi.fn()} />
          </Shell>,
        );
      });
      const nav = page.getByRole("navigation");
      const last = page.getByRole("button", { name: "Last item" }).element();
      for (const scale of [1, 1.25, 1.5, 1.75, 2]) {
        document.documentElement.style.fontSize = String(100 * scale) + "%";
        await document.fonts.ready;
        window.scrollTo(0, document.body.scrollHeight);
        const bar = nav.element().getBoundingClientRect();
        expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(bar.top);
        const undo = page.getByRole("button", { name: "Undo" }).element().parentElement;
        if (!undo) throw Error("Missing Undo surface");
        expect(undo.getBoundingClientRect().bottom).toBeLessThanOrEqual(bar.top);
        expect(bar.bottom).toBe(height);
        expect(bar.right).toBeLessThanOrEqual(width);
        const links = nav.getByRole("link").elements();
        expect(links).toHaveLength(4);
        if (scale === 1) expect(bar.height).toBe(65);
        for (const link of links) {
          const panel = link.getBoundingClientRect();
          const label = link.querySelector("span");
          if (!label) throw Error("Missing destination");
          expect(parseFloat(getComputedStyle(label).fontSize)).toBeCloseTo(13 * scale);
          const text = label.getBoundingClientRect();
          expect(text.left).toBeGreaterThanOrEqual(panel.left + 2);
          expect(text.right).toBeLessThanOrEqual(panel.right - 2);
          expect(panel.height).toBeGreaterThanOrEqual(44);
          const bookmark = link.querySelector(".chapter-bookmark")?.getBoundingClientRect();
          if (bookmark) expect(bookmark.right < text.left || bookmark.bottom < text.top).toBe(true);
          expect(
            link.contains(
              document.elementFromPoint(text.x + text.width / 2, text.y + text.height / 2),
            ),
          ).toBe(true);
          const art = getComputedStyle(link, "::before");
          const right = panel.left + parseFloat(art.width);
          const bottom =
            panel.top + parseFloat(getComputedStyle(link).borderTopWidth) + parseFloat(art.height);
          // The existing artwork meets the 1px leading above the label.
          expect(right <= text.left || bottom <= text.top + 1).toBe(true);
        }
      }
      nav.getByRole("link", { name: "Library" }).element().focus();
      await userEvent.keyboard("{Tab}");
      await expect.element(nav.getByRole("link", { name: "Discover" })).toHaveFocus();
    } finally {
      root.unmount();
      host.remove();
      document.documentElement.style.fontSize = previous;
      window.scrollTo(0, 0);
    }
  },
);

it("keeps desktop shortcuts above the complete chapter names at double text size", async () => {
  await page.viewport(1024, 520);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const previous = document.documentElement.style.fontSize;
  try {
    document.documentElement.style.fontSize = "200%";
    flushSync(() => {
      root.render(
        <Shell path="/calendar" date="2026-12-14">
          Week
        </Shell>,
      );
    });
    await document.fonts.ready;
    for (const link of page.getByRole("navigation").getByRole("link").elements()) {
      const hint = link.querySelector("kbd");
      const title = link.querySelector("span");
      if (!hint || !title) throw Error("Missing chapter name or keyboard hint");
      const text = title.getBoundingClientRect();
      expect(hint.getBoundingClientRect().bottom).toBeLessThan(text.top);
      expect(text.right).toBeLessThan(link.getBoundingClientRect().right);
    }
    const mast = host.querySelector("aside");
    if (!mast) throw Error("Missing issue rail");
    expect(mast.scrollWidth).toBe(mast.clientWidth);
  } finally {
    document.documentElement.style.fontSize = previous;
    root.unmount();
    host.remove();
  }
});

it.each([
  [1024, 390],
  [1100, 844],
  [1440, 900],
  [2560, 1080],
  [3440, 1080],
] as const)(
  "keeps the full home link and its keyboard focus in the rail at %i px",
  async (width, height) => {
    await page.viewport(width, height);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const previous = document.documentElement.style.fontSize;
    try {
      flushSync(() => {
        root.render(
          <Shell path="/calendar" date="2026-12-14">
            Week
          </Shell>,
        );
      });
      const home = page.getByRole("link", { name: "Celbound home" }).element();
      const mast = home.closest("aside");
      const sticker = home.querySelector("span");
      if (!mast || !sticker) throw Error("Missing cover lettering");
      for (const scale of [100, 125, 150, 175, 200]) {
        document.documentElement.style.fontSize = String(scale) + "%";
        await document.fonts.ready;
        page.getByRole("link", { name: "Up Next" }).element().focus();
        await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
        expect(document.activeElement).toBe(home);
        const bounds = home.getBoundingClientRect();
        const style = getComputedStyle(home);
        const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        expect.soft(bounds.left - ring).toBeGreaterThanOrEqual(0);
        expect.soft(bounds.right + ring).toBeLessThanOrEqual(mast.clientWidth);
        expect.soft(sticker.getBoundingClientRect().right).toBeLessThanOrEqual(mast.clientWidth);
        expect.soft(mast.scrollWidth).toBe(mast.clientWidth);
        expect.soft(bounds.top).toBeGreaterThanOrEqual(0);
        expect
          .soft(bounds.bottom)
          .toBeLessThan(page.getByRole("navigation").element().getBoundingClientRect().top);
      }
    } finally {
      document.documentElement.style.fontSize = previous;
      root.unmount();
      host.remove();
    }
  },
);
