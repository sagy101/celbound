import { expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { mount, series, episode } from "../show/components/catalog-fixture";
import { makeFeed } from "./feed";
import { Home } from "./Home";
import "../../ui/tokens.css";

it.each([320, 390, 1440])(
  "prints the episode number for the show link and leaves Watch independent at %i px",
  async (width) => {
    await page.viewport(width, 844);
    const feed = makeFeed(
      [
        series("The Last Train", {
          tmdbId: 6,
          episodes: [episode(151, { watched: true }), episode(152)],
        }),
      ],
      "2026-01-01",
      null,
    );
    const save = vi.fn();
    const cleanup = mount(<Home feed={feed} save={save} restore={vi.fn()} />);
    try {
      const watch = page.getByRole("button", { name: /Mark .* episode 152 watched/ });
      const link = page.getByRole("link", { name: "The Last Train" });
      const number = page.getByText("EP152", { exact: true }).element();
      await document.fonts.ready;
      await page.getByRole("heading", { name: "Continue watching" }).hover();
      const ink = getComputedStyle(number).color;
      const paper = getComputedStyle(document.body).color;
      const target = watch.element();
      const button = target.getBoundingClientRect();
      const position = number.getBoundingClientRect();
      const card = page.getByRole("article").element().getBoundingClientRect();
      const expectPrint = () => {
        expect(getComputedStyle(link.element()).backgroundColor).toBe(ink);
        expect(getComputedStyle(number).color).toBe(paper);
        expect(getComputedStyle(number, "::before").backgroundColor).toBe(ink);
        expect(number.getBoundingClientRect().toJSON()).toEqual(position.toJSON());
        expect(target.getBoundingClientRect().toJSON()).toEqual(button.toJSON());
        const hit = document.elementFromPoint(
          position.x + position.width / 2,
          position.y + position.height / 2,
        );
        expect(hit).toBe(link.element());
        // The turned corner is part of the same link.
        expect(document.elementFromPoint(card.right - 14, card.top + 14)).toBe(link.element());
      };
      await link.hover();
      expectPrint();
      const art = target.parentElement;
      if (!art) throw Error("Missing episode artwork");
      const count = page.getByText("S1 · 1 / 2 watched").element();
      const shadowOffsets = () =>
        [
          getComputedStyle(art).boxShadow,
          getComputedStyle(count).boxShadow,
          getComputedStyle(number).filter,
        ].map((shadow) => shadow.match(/-?[\d.]+px/g)?.[1]);
      expect(shadowOffsets()).toEqual(["5px", "5px", "5px"]);
      const press = vi.fn(shadowOffsets);
      link.element().addEventListener("mousedown", press, { once: true });
      link.element().addEventListener("click", (event) => {
        event.preventDefault();
      });
      await link.click();
      expect(press).toHaveReturnedWith(["2px", "2px", "2px"]);
      expect(shadowOffsets()).toEqual(["5px", "5px", "5px"]);
      await page.getByRole("heading", { name: "Continue watching" }).hover();
      target.focus();
      await userEvent.keyboard("{Tab}");
      await expect.element(link).toHaveFocus();
      // The default canary ring disappears on this yellow stock.
      expect.soft(getComputedStyle(link.element(), "::after").outlineColor).toBe(ink);
      expectPrint();
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      await expect.element(watch).toHaveFocus();
      await watch.hover();
      await Promise.all(target.getAnimations().map((animation) => animation.finished));
      expect(target.getBoundingClientRect().toJSON()).toEqual(button.toJSON());
      expect(getComputedStyle(number).color).toBe(ink);
      expect(save).not.toHaveBeenCalled();
    } finally {
      cleanup();
    }
  },
);

it("clears a touch impression on release or a rail swipe without activating Watch", () => {
  const save = vi.fn();
  const cleanup = mount(
    <Home
      feed={makeFeed([series("Signal Lost")], "2026-01-01", null)}
      save={save}
      restore={vi.fn()}
    />,
  );
  try {
    const link = page.getByRole("link", { name: "Signal Lost" }).element();
    const number = page.getByText("EP02", { exact: true }).element();
    const ink = getComputedStyle(number).color;
    const frame = page.getByRole("button", { name: /Mark Signal Lost/ }).element().parentElement;
    if (!frame) throw Error("Missing episode artwork");
    const rest = getComputedStyle(frame).boxShadow;
    const touch = (event: string) =>
      link.dispatchEvent(
        new PointerEvent(event, { pointerType: "touch", bubbles: true, isPrimary: true }),
      );
    for (const end of ["pointercancel", "pointerup"]) {
      touch("pointerdown");
      expect(getComputedStyle(number).color).toBe(getComputedStyle(document.body).color);
      expect(getComputedStyle(frame).boxShadow).not.toBe(rest);
      touch(end);
      expect(getComputedStyle(frame).boxShadow).toBe(rest);
      expect(getComputedStyle(number).color).toBe(ink);
    }
    expect(save).not.toHaveBeenCalled();
  } finally {
    cleanup();
  }
});

it.each(["touch", "hybrid"])(
  "clears the title and numeral as a touch becomes a rail drag on %s",
  async (input) => {
    await page.viewport(360, 800);
    const feed = makeFeed(
      [series("Day Train"), series("Night Train", { tmdbId: 9 })],
      "2026-01-01",
      null,
    );
    const save = vi.fn();
    const cleanup = mount(<Home feed={feed} save={save} restore={vi.fn()} />);
    const browser = cdp();
    try {
      await page.getByRole("heading", { name: "Continue watching" }).hover();
      await browser.send("Emulation.setTouchEmulationEnabled", { enabled: input === "touch" });
      await document.fonts.ready;
      const link = page.getByRole("link", { name: "Day Train" }).element();
      const card = link.closest("article");
      const rail = card?.parentElement;
      const number = card?.querySelector(".numeral");
      if (!number || !rail) throw Error("Missing episode rail");
      const ink = getComputedStyle(number).color;
      const paper = getComputedStyle(link).backgroundColor;
      const box = number.getBoundingClientRect();
      const frame = window.frameElement?.getBoundingClientRect();
      const touch = (type: "touchStart" | "touchMove" | "touchEnd", dx = 0) => {
        const x = (frame?.x ?? 0) + (box.left + 120 - dx) * (frame ? frame.width / innerWidth : 1);
        const y =
          (frame?.y ?? 0) + (box.top + box.height / 2) * (frame ? frame.height / innerHeight : 1);
        return browser.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: type === "touchEnd" ? [] : [{ id: 1, x, y }],
        });
      };
      // Hold navigation on the same page so Chromium retains its touch hover.
      const open = vi.fn((event: Event) => {
        event.preventDefault();
      });
      link.addEventListener("click", open);
      if (input === "hybrid") await page.getByRole("link", { name: "Day Train" }).hover();
      await touch("touchStart");
      await touch("touchEnd");
      expect.soft(getComputedStyle(number).color).toBe(ink);
      await expect.poll(() => open.mock.calls.length).toBe(1);
      await expect.poll(() => link.matches(":active")).toBe(false);
      await touch("touchStart");
      expect(getComputedStyle(number).color).not.toBe(ink);
      // Chromium can acknowledge the gesture before routing its first move to the link.
      const moved = vi.fn();
      link.addEventListener("pointermove", moved, { once: true });
      await touch("touchMove", 9);
      await expect.poll(() => moved.mock.calls.length).toBe(1);
      expect.soft(getComputedStyle(number).color).toBe(ink);
      await touch("touchMove", 35);
      await touch("touchMove", 90);
      await expect.poll(() => rail.scrollLeft).toBeGreaterThan(0);
      expect.soft(getComputedStyle(link).backgroundColor).toBe(paper);
      const settled = new Promise<void>((resolve) => {
        rail.addEventListener(
          "scrollend",
          () => {
            resolve();
          },
          { once: true },
        );
      });
      await touch("touchEnd");
      await settled;
      if (input === "hybrid") {
        await page.getByRole("heading", { name: "Continue watching" }).hover();
        await page.getByRole("link", { name: "Day Train" }).hover();
        expect(getComputedStyle(link).backgroundColor).toBe(ink);
        expect(getComputedStyle(number).color).not.toBe(ink);
      }
      expect(open).toHaveBeenCalledTimes(1);
      expect(save).not.toHaveBeenCalled();
    } finally {
      cleanup();
      await browser.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  },
);
