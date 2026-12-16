import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { EntryMemory } from "../../../ui/entry-memory";
import "../../../ui/tokens.css";
import { episode, series } from "./catalog-fixture";
import { ShowPage } from "./ShowPage";

const show = series("Summer Train", {
  episodes: [episode(1), episode(2, { seasonNumber: 2 }), episode(3, { seasonNumber: 0 })],
});
const host = document.createElement("div");
let root: Root;
const change = vi.fn();
beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
  change.mockClear();
});
afterEach(() => {
  root.unmount();
  host.remove();
});

// Keep the shell mounted while navigation replaces its outlet.
function visit(entry: string, episodes = entry === "library" ? null : show.episodes) {
  flushSync(() => {
    root.render(
      <EntryMemory entry={entry}>
        {episodes === null ? (
          <h2>Library</h2>
        ) : (
          <ShowPage
            key={show.tmdbId}
            show={{ ...show, episodes }}
            onChange={change}
            today="2026-12-13"
          />
        )}
      </EntryMemory>,
    );
  });
}

const seasonOne = page.getByRole("button", { name: /^Season 1 / });
const seasonTwo = page.getByRole("button", { name: /^Season 2 / });
const specials = page.getByRole("button", { name: /^Specials / });

it("restores a manually opened season on Back without changing a fresh visit to the same show", async () => {
  visit("original");
  await seasonTwo.click();
  visit("library");
  visit("fresh");
  await expect.element(seasonOne, { timeout: 500 }).toHaveAttribute("aria-expanded", "true");
  visit("library");
  visit("original");
  await expect.element(seasonTwo, { timeout: 500 }).toHaveAttribute("aria-expanded", "true");
  await expect.element(page.getByRole("heading", { name: "Chapter 2" })).toBeVisible();
  expect(change).not.toHaveBeenCalled();
});

it("keeps a season selected while the next page is loading on the departing Show", async () => {
  visit("original");
  // The URL advances before the Library loader replaces the still-interactive Show.
  visit("library", show.episodes);
  await seasonTwo.click();
  await expect.element(seasonTwo, { timeout: 500 }).toHaveAttribute("aria-expanded", "true");
  visit("library");
  visit("original");
  await expect.element(seasonTwo, { timeout: 500 }).toHaveAttribute("aria-expanded", "true");
  expect(change).not.toHaveBeenCalled();
});

it("remembers Specials and an explicitly collapsed guide separately", async () => {
  visit("original");
  await specials.click();
  visit("library");
  visit("original");
  await expect.element(specials, { timeout: 500 }).toHaveAttribute("aria-expanded", "true");
  await specials.click();
  visit("library");
  visit("original");
  await expect.element(seasonOne, { timeout: 500 }).toHaveAttribute("aria-expanded", "false");
  await expect.element(specials, { timeout: 500 }).toHaveAttribute("aria-expanded", "false");
});

it("falls back to the current season when the remembered season disappears", async () => {
  visit("original");
  await seasonTwo.click();
  visit("library");
  visit("original", [episode(1)]);
  await expect.element(seasonOne, { timeout: 500 }).toHaveAttribute("aria-expanded", "true");
  await expect.element(page.getByRole("heading", { name: "Chapter 1" })).toBeVisible();
});

it("jumping after Back focuses the episode and restores automatic progress on later returns", async () => {
  visit("original");
  await specials.click();
  visit("library");
  visit("original");
  await page.getByRole("button", { name: "Jump to S01E01" }).click();
  await expect.element(page.getByRole("heading", { name: "Chapter 1" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  visit("library");
  visit(
    "original",
    show.episodes.map((e) => ({ ...e, watched: e.seasonNumber === 1 })),
  );
  await expect.element(seasonTwo, { timeout: 500 }).toHaveAttribute("aria-expanded", "true");
  expect(change).not.toHaveBeenCalled();
});

it.each([
  { episodeState: "unchecked", motion: "no-preference", scale: 0.8 },
  { episodeState: "checked", motion: "no-preference", scale: 0.8 },
  { episodeState: "unchecked", motion: "reduce", scale: 1 },
])(
  "highlights the episode check and presses only its icon ($episodeState, $motion)",
  async ({ episodeState, motion, scale }) => {
    const browser = cdp();
    await browser.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: motion }],
    });
    try {
      visit("press", [episode(1, { watched: true }), episode(2)]);
      await document.fonts.ready;
      const checked = page.getByRole("button", { name: "Mark S01E01 unwatched", exact: true });
      const stock = getComputedStyle(checked.element()).backgroundColor;
      const target =
        episodeState === "checked"
          ? checked
          : page.getByRole("button", { name: "Mark S01E02 watched", exact: true });
      const button = target.element();
      const icon = button.querySelector("svg");
      if (!icon) throw Error("Missing episode check");
      const settle = () =>
        Promise.all(button.getAnimations({ subtree: true }).map((a) => a.finished));
      await target.hover();
      await settle();
      expect.soft(getComputedStyle(button).borderTopColor).toBe(stock);
      expect(getComputedStyle(icon).opacity).toBe("1");
      const width = icon.getBoundingClientRect().width;
      const box = button.getBoundingClientRect();
      await userEvent.pointer({ target, keys: "[MouseLeft>]" });
      try {
        await settle();
        expect(button.matches(":hover:active")).toBe(true);
        expect(getComputedStyle(icon).opacity).toBe("1");
        expect(icon.getBoundingClientRect().width / width).toBeCloseTo(scale);
        expect(button.getBoundingClientRect().toJSON()).toEqual(box.toJSON());
      } finally {
        const coords = { x: 1, y: box.top + box.height / 2 };
        await userEvent.pointer({ coords, keys: "[/MouseLeft]" });
      }
      await settle();
      if (episodeState === "unchecked") {
        expect(getComputedStyle(icon).opacity).toBe("0");
        expect(getComputedStyle(button).borderTopColor).not.toBe(stock);
      }
      expect(change).not.toHaveBeenCalled();
    } finally {
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);
