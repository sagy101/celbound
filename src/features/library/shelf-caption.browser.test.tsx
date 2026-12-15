import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount, series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

const shows = Array.from({ length: 24 }, (_, i) => {
  const show = series("Radio " + String(i).padStart(3, "0"), { tmdbId: i + 1 });
  return {
    show,
    facts: showFacts(show, "2026-12-15"),
    spine: {
      watch: { id: i + 1, season: 1, episode: 2 },
      unwatch: { id: i + 31, season: 1, episode: 1 },
    },
  };
});
const actions = {
  save: () => Promise.resolve({ undoToken: null, milestone: null }),
  restore: () => Promise.resolve({ restored: 0, skipped: 0 }),
};

it.each(["100%", "200%"])(
  "keeps the selected caption clear of tabs on a pointer turn at %s",
  async (size) => {
    await page.viewport(360, 800);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = size;
    const cleanup = mount(
      <Shell path="/library" date="2026-12-15">
        <Library shows={shows} actions={actions} />
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const book = page.getByRole("link", { name: /^Watching Radio 014/ });
      const name = page.getByRole("heading", { name: "Radio 014" });
      const posters = page.getByRole("button", { name: "Posters", exact: true });
      const spines = page.getByRole("button", { name: "Spines", exact: true });
      async function place(top: number) {
        window.scrollBy({
          top: book.element().getBoundingClientRect().top - top,
          behavior: "instant",
        });
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      }
      function readable() {
        const title = name.element();
        const box = title.getBoundingClientRect();
        return [box.top + 1, box.bottom - 1].every((y) =>
          title.contains(document.elementFromPoint(box.x + box.width / 2, y)),
        );
      }
      await place(188);
      await spines.click();
      await expect.element(book).toHaveAttribute("aria-current", "location");
      // Keep the whole spine in view near the tabs. Its taller poster needs more room.
      await place(500);
      expect(readable()).toBe(true);
      const before = window.scrollY;
      await posters.click();
      await expect.element(posters).toHaveFocus();
      await expect.element(book).toHaveAttribute("aria-current", "location");
      expect(readable()).toBe(true);
      await spines.click();
      expect(Math.abs(window.scrollY - before)).toBeLessThanOrEqual(1);
      expect(readable()).toBe(true);
    } finally {
      cleanup();
      document.documentElement.style.fontSize = original;
      window.scrollTo(0, 0);
    }
  },
);

it("keeps the bookmark clear of enlarged spine titles on a landscape phone", async () => {
  await page.viewport(808, 360);
  const root = document.documentElement;
  const original = root.style.fontSize;
  root.style.fontSize = "200%";
  const name = "The Midnight Express to the Sky";
  const entries = shows.map((entry) => ({ ...entry, show: { ...entry.show, name } }));
  const cleanup = mount(<Library shows={entries} actions={actions} />);
  try {
    await document.fonts.ready;
    const book = page.getByRole("list").getByRole("link").nth(12);
    window.scrollBy(0, book.element().getBoundingClientRect().top - 150);
    await page.getByRole("button", { name: "Spines" }).click();
    await expect.element(book, { timeout: 700 }).toHaveAttribute("aria-current", "location");
    const link = book.element();
    const ribbon = getComputedStyle(link, "::after");
    const right = link.getBoundingClientRect().right - parseFloat(ribbon.right);
    const left = right - parseFloat(ribbon.width);
    const range = document.createRange();
    range.selectNodeContents(book.getByRole("heading").element());
    const line = range.getClientRects()[0];
    if (!line) throw Error("Missing title");
    expect(Math.min(right, line.right) - Math.max(left, line.left)).toBeLessThanOrEqual(0);
  } finally {
    cleanup();
    root.style.fontSize = original;
    window.scrollTo(0, 0);
  }
});
