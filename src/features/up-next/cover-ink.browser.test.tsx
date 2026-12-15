import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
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
      const number = page.getByLabelText("Episode 152").element();
      await document.fonts.ready;
      await page.getByRole("heading", { name: "Continue watching" }).hover();
      const ink = getComputedStyle(number).color;
      const paper = getComputedStyle(document.body).color;
      const target = watch.element();
      const button = target.getBoundingClientRect();
      const position = number.getBoundingClientRect();
      const card = page.getByRole("article").element().getBoundingClientRect();
      const expectPrint = () => {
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
    const number = page.getByLabelText("Episode 2").element();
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
