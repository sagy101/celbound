import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { DiscoverPage } from "../discover/DiscoverPage";
import { SearchPage } from "../search/SearchPage";
import { mount } from "../show/components/catalog-fixture";
import "../../ui/tokens.css";

const picks = Array.from({ length: 6 }, (_, i) => ({
  id: i + 1,
  tmdbId: i + 1,
  title: "Rain " + String(i + 1),
  poster: null,
  banner: null,
  trailer: null,
  genres: [],
  services: [],
  premiere: null,
  score: 80,
  why: "Mystery",
  wildcard: false,
  inLibrary: false,
}));
const longTitle = ("Rain " + "fall ".repeat(33)).trim();
const hits = Array.from({ length: 24 }, (_, i) => ({
  tmdbId: i + 1,
  name: i === 14 ? longTitle : "Rain " + String(i + 1),
  posterPath: null,
  firstAirDate: null,
  inLibrary: false,
}));

it.each([
  ["/discover", "clipped", 800],
  ["/search", "clipped", 800],
  ["/discover", "fits", 800],
  ["/search", "fits", 800],
  ["/search", "focus moved", 800],
  ["/search", "tall", 800],
  ["/search", "tall", 690],
] as const)(
  "Back after a shorter viewport in %s preserves reading position (%s at %i px)",
  async (path, state, height) => {
    await page.viewport(390, 844);
    const original = location.href;
    const search = path === "/search";
    const tall = state === "tall";
    const root = document.documentElement;
    const font = root.style.fontSize;
    if (tall) root.style.fontSize = "200%";
    const cleanup = mount(
      <Shell path={path} date="2026-12-14">
        {search ? (
          <SearchPage
            shows={[]}
            search={() => Promise.resolve(hits)}
            preview={vi.fn()}
            add={vi.fn()}
          />
        ) : (
          <DiscoverPage
            data={{ season: "Fall", nextSeason: "Winter", picks, sequels: [], upcoming: [] }}
            add={vi.fn()}
            dismiss={vi.fn()}
          />
        )}
      </Shell>,
    );
    try {
      if (search) await page.getByRole("searchbox").fill("Rain");
      const name = tall ? longTitle : search ? "Rain 14" : "Rain 3";
      const link = page.getByRole("link", { name, exact: true });
      await expect.element(link).toBeVisible();
      await document.fonts.ready;
      const title = link.element();
      const dock = () => page.getByRole("complementary").element().getBoundingClientRect().top;
      title.focus({ preventScroll: true });
      const gap = state === "fits" ? 100 : 8;
      window.scrollBy({
        top: title.getBoundingClientRect().bottom - dock() + gap,
        behavior: "instant",
      });
      const before = window.scrollY;
      expect(before).toBeGreaterThan(0);
      await userEvent.keyboard("{Enter}");
      const dialog = page.getByRole("dialog");
      await expect.element(dialog).toBeVisible();
      if (!search) {
        await userEvent.keyboard("{ArrowRight}");
        await expect.element(dialog).toHaveAccessibleName("Rain 4");
      }
      await page.viewport(390, height);
      const other = page.getByRole("link", { name: "Library", exact: true });
      if (state === "focus moved")
        title.addEventListener(
          "focus",
          () => {
            queueMicrotask(() => {
              other.element().focus({ preventScroll: true });
            });
          },
          { once: true },
        );
      history.back();
      await expect.element(dialog).not.toBeInTheDocument();
      await expect.element(state === "focus moved" ? other : link).toHaveFocus();
      await new Promise(requestAnimationFrame);
      if (state === "fits" || state === "focus moved") expect(window.scrollY).toBe(before);
      if (state === "focus moved") return;
      const box = title.getBoundingClientRect();
      if (tall) {
        const index = document.querySelector(".search-index");
        if (!index) throw new Error("Missing search index");
        expect(box.top).toBeGreaterThan(index.getBoundingClientRect().bottom);
        expect(title.contains(document.elementFromPoint(box.x + box.width / 2, box.y + 2))).toBe(
          true,
        );
      } else expect(box.bottom).toBeLessThanOrEqual(dock());
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(
        title.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
      ).toBe(true);
      expect(window.scrollY - before).toBeLessThanOrEqual(844 - height + 1);
    } finally {
      cleanup();
      root.style.fontSize = font;
      history.replaceState(null, "", original);
    }
  },
);
