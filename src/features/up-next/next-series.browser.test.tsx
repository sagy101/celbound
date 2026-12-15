import { expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount } from "../show/components/catalog-fixture";
import { WatchFeedback } from "../show/components/watch-feedback";
import { LastEpisode } from "./queue-fixture";
import "../../ui/tokens.css";

it.each([
  ["completed", "keyboard", "reduce"],
  ["caught-up", "pointer", "no-preference"],
] as const)(
  "keeps the long next title and Watch clear of %s Undo with doubled landscape text",
  async (milestone, input, motion) => {
    await page.viewport(800, 360);
    const browser = cdp();
    await browser.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: motion }],
    });
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "200%";
    let confirm!: () => void;
    const saveHold = new Promise<void>((resolve) => {
      confirm = resolve;
    });
    const titles = [
      "The Last Overnight Train to the City Beyond the Endless Sea and Home Again",
      "The Ember Library at the Edge of the World",
      "A Song for the Frost",
      "Tales of Raven Street",
    ];
    const cleanup = mount(
      <Shell path="/" date="2026-12-14">
        <WatchFeedback>
          <LastEpisode
            titles={titles}
            milestone={milestone}
            saveHold={saveHold}
            week={milestone === "caught-up"}
          />
        </WatchFeedback>
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const watch = page.getByRole("button", { name: /Mark The Last Overnight/ });
      if (input === "keyboard") {
        watch.element().focus();
        await userEvent.keyboard("{Enter}");
      } else await watch.click();
      const undo = page.getByRole("button", { name: "Undo" });
      await expect.element(undo).not.toBeInTheDocument();
      confirm();
      await expect.element(undo, { timeout: 1000 }).toBeEnabled();
      const next = page.getByRole("link", { name: /The Ember Library/ }).first();
      await expect.element(next, { timeout: 1000 }).toHaveFocus();
      const receipt = undo.element().closest(".undo-toast");
      if (!receipt) throw Error("Missing receipt");
      const title = next.element().getBoundingClientRect();
      expect.soft(title.top).toBeGreaterThanOrEqual(0);
      expect.soft(title.bottom).toBeLessThanOrEqual(receipt.getBoundingClientRect().top);
      const tick = page.getByRole("button", { name: /Mark The Ember Library/ });
      const number = next.element().closest("article")?.querySelector(".numeral");
      if (!number) throw Error("Missing next episode number");
      const bounds = number.getBoundingClientRect();
      expect.soft(bounds.top).toBeGreaterThanOrEqual(0);
      expect.soft(bounds.bottom).toBeLessThanOrEqual(receipt.getBoundingClientRect().top);
      expect.soft(bounds.right).toBeLessThan(tick.element().getBoundingClientRect().left);
      for (const target of [next.element(), tick.element(), undo.element()]) {
        const box = target.getBoundingClientRect();
        for (const y of [box.top + 2, box.y + box.height / 2, box.bottom - 2]) {
          expect
            .soft(target.contains(document.elementFromPoint(box.x + box.width / 2, y)))
            .toBe(true);
        }
      }
      await undo.click();
      await expect.element(watch).toBeEnabled();
    } finally {
      cleanup();
      document.documentElement.style.fontSize = original;
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);

it.each([480, 568])(
  "keeps the next keyboard target above wrapped Undo at %i with double text",
  async (width) => {
    await page.viewport(width, 320);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "200%";
    const cleanup = mount(
      <Shell path="/" date="2026-12-14">
        <WatchFeedback>
          <LastEpisode />
        </WatchFeedback>
      </Shell>,
    );
    try {
      await document.fonts.ready;
      page
        .getByRole("button", { name: /Mark Almond/ })
        .element()
        .focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(page.getByRole("button", { name: "Undo" })).toBeVisible();
      const first = page.getByRole("link", { name: "Basil" }).first();
      await expect.element(first).toHaveFocus();
      for (let i = 0; i < 12; i++) {
        const focused = document.activeElement;
        if (!(focused instanceof HTMLElement)) throw Error("Missing focus");
        const box = focused.getBoundingClientRect();
        const center = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        expect
          .soft(focused.contains(center), "Target " + String(i) + " " + focused.textContent)
          .toBe(true);
        await userEvent.tab();
      }
    } finally {
      document.documentElement.style.fontSize = original;
      cleanup();
    }
  },
);

it.each([
  [320, 568, 200, "undo"],
  [390, 680, 200, "expire"],
  [360, 800, 200, "pointer"],
  [414, 765, 200, "undo"],
  [620, 700, 150, "undo"],
] as const)(
  "keeps the next series above a wrapped receipt at %i × %i with %i percent text (%s)",
  async (width, height, scale, action) => {
    await page.viewport(width, height);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = String(scale) + "%";
    const titles = [
      "The Last Overnight Train to the City Beyond the Endless Sea and Home Again",
      "Day Break",
    ];
    const cleanup = mount(
      <Shell path="/" date="2026-12-14">
        <WatchFeedback>
          <LastEpisode titles={titles} week={false} />
        </WatchFeedback>
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const watch = page.getByRole("button", { name: /Mark The Last Overnight/ });
      if (action === "expire") vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      if (action === "pointer") await watch.click();
      else {
        watch.element().focus();
        await userEvent.keyboard("{Enter}");
      }
      const next = page.getByRole("link", { name: "Day Break" });
      await expect.element(next).toHaveFocus();
      const undo = page.getByRole("button", { name: "Undo" });
      const receipt = undo.element().closest(".undo-toast");
      if (!receipt) throw Error("Missing receipt");
      if (action === "pointer") {
        await expect
          .poll(() => next.element().getBoundingClientRect().bottom)
          .toBeLessThanOrEqual(receipt.getBoundingClientRect().top);
        await undo.click();
        await expect.element(watch).toBeVisible();
        return;
      }
      const box = next.element().getBoundingClientRect();
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(receipt.getBoundingClientRect().top);
      if (action === "expire") {
        await vi.advanceTimersByTimeAsync(5000);
        await expect.element(undo).not.toBeInTheDocument();
        await expect.element(next).toHaveFocus();
        expect(next.element().getBoundingClientRect().top).toBeCloseTo(box.top, 0);
        return;
      }
      await userEvent.tab();
      await expect.element(undo).toHaveFocus();
      expect.soft(next.element().getBoundingClientRect().top).toBeCloseTo(box.top, 0);
      await userEvent.keyboard("{Enter}");
      await expect.element(watch, { timeout: 500 }).toHaveFocus();
    } finally {
      vi.useRealTimers();
      document.documentElement.style.fontSize = original;
      cleanup();
    }
  },
);
