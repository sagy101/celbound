import { useState } from "react";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { makeFeed } from "./feed";
import { Home } from "./Home";
import "../../ui/tokens.css";

function ReadingWeek({ finale }: { finale: string }) {
  const [watched, setWatched] = useState<number[]>([]);
  const shows = [finale, "Blue Pier", "Winter Train", "Evening Star", "Late Mail"].map((name, i) =>
    series(name, {
      tmdbId: i + 7,
      episodes: [
        episode(i * 10 + 1, { watched: true }),
        episode(i * 10 + 2, { watched: watched.includes(i * 10 + 2) }),
        ...(i ? [episode(i * 10 + 3), episode(i * 10 + 4, { airDate: "2026-12-15" })] : []),
      ],
    }),
  );
  return (
    <Shell path="/" date="2026-12-14">
      <Home
        feed={makeFeed(shows, "2026-12-14", null)}
        save={(id) => {
          setWatched((seen) => [...seen, id]);
          return Promise.resolve({
            undoToken: String(id),
            milestone: id === 2 ? "completed" : null,
          });
        }}
        restore={vi.fn()}
      />
    </Shell>
  );
}

it.each([
  "Aster Line",
  "Aster Line and the Last Train",
  "Aster Line and the Last Overnight Train Home",
])(
  "keeps the entire weekly title readable when tabbing past two receipts after %s",
  async (finale) => {
    await page.viewport(1000, 620);
    const cleanup = mount(<ReadingWeek finale={finale} />);
    try {
      await document.fonts.ready;
      await page.getByRole("button", { name: /Mark Aster Line/ }).click();
      await expect.element(page.getByText("Series completed")).toBeVisible();
      await page.getByRole("button", { name: /Mark Blue Pier/ }).click();
      await expect.element(page.getByRole("button", { name: "Undo" }).nth(1)).toBeVisible();
      const week = page.getByRole("link", { name: "Airing next 7 days" });
      week.element().focus();
      await userEvent.tab();
      const title = page.getByRole("link", { name: "Blue Pier" }).last();
      await expect.element(title).toHaveFocus();
      const el = title.element();
      const box = el.getBoundingClientRect();
      for (const x of [box.left + 1, box.right - 1]) {
        expect(el.contains(document.elementFromPoint(x, box.bottom - 1))).toBe(true);
      }
    } finally {
      cleanup();
    }
  },
);
