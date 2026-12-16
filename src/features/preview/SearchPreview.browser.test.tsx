import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { serveCatalogMedia } from "../../tests/catalog-media";
import { mount } from "../show/components/catalog-fixture";
import { SearchPage } from "../search/SearchPage";
import { Story } from "./Story";
import type { Details } from "./details";
import "../../ui/tokens.css";

const name = "Tide Post II · Lantern Crossing";
const details: Details = {
  title: name,
  original: "Ushio no Fumi II",
  overview: "A postmaster inherits an old ferry route.",
  genres: ["Drama"],
  status: "Ended",
  poster:
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750" viewBox="0 0 200 300"><rect width="200" height="300" fill="navy"/><circle cx="100" cy="90" r="60" fill="orange"/></svg>',
    ),
  backdrop: null,
  year: "2021",
  seasons: 2,
  episodes: 9,
  seasonCounts: [
    { season: 1, episodes: 3 },
    { season: 2, episodes: 6 },
  ],
  inLibrary: false,
};

function centerHit(el: Element) {
  const box = el.getBoundingClientRect();
  return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
}

const seriesTrailer = "https://www.youtube.com/watch?v=DemoVideo00";

it("offers the Search series trailer without opening a player until Play", async () => {
  await page.viewport(360, 800);
  await serveCatalogMedia();
  const url = location.href;
  const add = vi.fn();
  const hit = { tmdbId: 702, name, posterPath: "/tide.jpg", firstAirDate: null, inLibrary: false };
  const cleanup = mount(
    <SearchPage
      shows={[]}
      search={() => Promise.resolve([hit])}
      read={() => Promise.resolve({ ...details, seriesTrailer })}
      preview={() => Promise.resolve([])}
      add={add}
    />,
  );
  try {
    await page.getByRole("searchbox").fill("Ushio");
    const result = page.getByRole("link", { name });
    await expect.element(result).toBeVisible();
    expect(result.element().querySelector("img")?.getAttribute("src")).toBe(
      "https://image.tmdb.org/t/p/w92/tide.jpg",
    );
    await result.click();
    const story = page.getByRole("dialog");
    await expect.element(story.getByText(details.overview)).toBeVisible();
    expect(story.element().querySelector("img")?.getAttribute("src")).toBe(
      "https://image.tmdb.org/t/p/w500/tide.jpg",
    );
    await expect.element(story.getByText("Series trailer · TMDB"), { timeout: 500 }).toBeVisible();
    const link = story.getByRole("link", { name: "Watch on YouTube" });
    await expect.element(link).toHaveAttribute("href", seriesTrailer);
    const frame = () => story.element().querySelector("iframe");
    expect(frame()).toBeNull();
    await story.getByRole("button", { name: "Play trailer" }).click();
    await expect.poll(() => frame()?.src).toContain("/embed/DemoVideo00?");
    expect(frame()?.src).toContain("mute=1");
    await expect
      .element(story.getByText("Use the speaker for sound. No video? Try YouTube."))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(result).toHaveFocus();
    expect(document.querySelector("iframe")).toBeNull();
    expect(add).not.toHaveBeenCalled();
  } finally {
    cleanup();
    history.replaceState(null, "", url);
  }
});

it.each([null, "https://www.youtube.com/watch?v=DemoVideo01"])(
  "never substitutes the series trailer for a Discover release with trailer %s",
  async (trailer) => {
    const cleanup = mount(
      <Story
        id={702}
        releaseId={9}
        poster={null}
        title={name}
        trailer={trailer}
        read={() => Promise.resolve({ ...details, seriesTrailer })}
        close={vi.fn()}
      >
        <button>Plan series</button>
      </Story>,
    );
    try {
      const story = page.getByRole("dialog");
      await expect.element(story.getByText(details.overview)).toBeVisible();
      expect(story.element().querySelector(".screening a")?.getAttribute("href")).toBe(
        trailer ?? undefined,
      );
      expect(story.element().querySelector("iframe")).toBeNull();
    } finally {
      cleanup();
    }
  },
);

it.each([
  [800, 360, 200, name],
  // Reserve the width taken by a conventional desktop scrollbar.
  [784, 360, 200, name],
  [360, 800, 200, name],
  [800, 360, 100, "Last Train"],
] as const)(
  "keeps Search preview controls in reach at %i × %i at %i percent text for %s",
  async (width, height, scale, title) => {
    await page.viewport(width, height);
    const hit = {
      tmdbId: 702,
      name: title,
      posterPath: null,
      firstAirDate: null,
      inLibrary: false,
    };
    let resolve!: (data: Details) => void;
    const late = new Promise<Details>((done) => {
      resolve = done;
    });
    const add = vi.fn();
    const url = location.href;
    const root = document.documentElement;
    const original = root.style.fontSize;
    root.style.fontSize = String(scale) + "%";
    const cleanup = mount(
      <SearchPage
        shows={[]}
        search={() => Promise.resolve([hit])}
        read={() => late}
        lookup={() => Promise.resolve({})}
        preview={() => Promise.resolve([])}
        add={add}
      />,
    );
    try {
      await page.getByRole("searchbox").fill("Ushio");
      const link = page.getByRole("link", { name: title });
      await link.click();
      const story = page.getByRole("dialog");
      await expect.element(story.getByText("Opening the story…")).toBeVisible();
      await document.fonts.ready;
      const sheet = story.element();
      const close = story.getByRole("button", { name: "Close", exact: true }).element();
      const action = story.getByRole("button", { name: "Add to library" }).element();
      const listings = story.getByRole("button", { name: /Where to watch/ }).element();
      function checkOpening() {
        expect(sheet.scrollTop).toBe(0);
        expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
        for (const button of width > height ? [close, action, listings] : [close, action]) {
          const rect = button.getBoundingClientRect();
          expect(rect.width).toBeGreaterThanOrEqual(44);
          expect(rect.height).toBeGreaterThanOrEqual(44);
          expect(rect.top).toBeGreaterThanOrEqual(sheet.getBoundingClientRect().top);
          expect(rect.bottom, button.textContent).toBeLessThanOrEqual(
            sheet.getBoundingClientRect().bottom,
          );
          expect(centerHit(button)).toBe(true);
        }
        return action.getBoundingClientRect();
      }
      const before = checkOpening();
      resolve({ ...details, title });
      await expect.element(story.getByText(details.overview)).toBeVisible();
      const image = sheet.querySelector("img");
      if (!image) throw Error("Missing preview cover");
      await image.decode();
      const after = checkOpening();
      expect([after.left, after.top]).toEqual([before.left, before.top]);
      // Measure the jacket after the opening turn has settled.
      const plate = image.closest(".story-plate");
      if (!plate) throw Error("Missing jacket");
      await Promise.all(plate.getAnimations().map((turn) => turn.finished));
      const cover = image.getBoundingClientRect();
      if (width > height) {
        expect(cover.height / cover.width).toBeCloseTo(1.5, 2);
        expect(cover.top).toBeGreaterThanOrEqual(sheet.getBoundingClientRect().top);
        expect(cover.bottom).toBeLessThanOrEqual(sheet.getBoundingClientRect().bottom);
      }
      const visibleHeight =
        Math.min(cover.bottom, sheet.getBoundingClientRect().bottom) - cover.top;
      expect(visibleHeight).toBeGreaterThanOrEqual(64);
      expect(cover.width).toBeGreaterThanOrEqual(64);
      expect(
        document.elementFromPoint(cover.x + cover.width / 2, cover.top + visibleHeight / 2),
      ).toBe(image);

      const toggle = story.getByText("Episodes by season");
      expect(document.activeElement).toBe(close);
      await userEvent.tab();
      expect(document.activeElement).toBe(action);
      await userEvent.tab();
      expect(document.activeElement).toBe(listings);
      await userEvent.tab();
      await expect.element(toggle).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      const second = story.getByText("6 episodes");
      await expect.element(second).toBeVisible();
      await expect.poll(() => centerHit(second.element())).toBe(true);
      await userEvent.keyboard("{Escape}");
      await expect.element(link).toHaveFocus();
      expect(add).not.toHaveBeenCalled();
    } finally {
      cleanup();
      root.style.fontSize = original;
      history.replaceState(null, "", url);
    }
  },
);
