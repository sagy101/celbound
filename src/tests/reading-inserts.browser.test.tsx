import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { PickNote } from "../features/discover/PickNote";
import { SeriesFacts } from "../features/preview/SeriesFacts";
import { ShowHero } from "../features/show/components/ShowHero";
import { mount, series } from "../features/show/components/catalog-fixture";
import "../features/show/components/show.css";
import "../features/preview/story.css";
import "../ui/tokens.css";

const show = series("Summer Train");
const card = {
  id: 9,
  tmdbId: 4,
  title: show.name,
  poster: null,
  banner: null,
  trailer: null,
  genres: [],
  services: [],
  premiere: null,
  score: null,
  why: "",
  wildcard: true,
  inLibrary: false,
};
const info = {
  ...card,
  backdrop: null,
  original: show.name,
  overview: show.overview,
  status: "Ended",
  year: "2020",
  seasons: 2,
  episodes: 24,
  seasonCounts: [
    { season: 1, episodes: 12 },
    { season: 2, episodes: 12 },
  ],
};

// Observe the actual disclosure height. Chromium omits native details content from getAnimations().
async function turn(insert: HTMLDetailsElement, summary: HTMLElement) {
  const heights = new Set<number>();
  summary.click();
  const start = performance.now();
  do {
    await new Promise(requestAnimationFrame);
    heights.add(insert.offsetHeight);
  } while (performance.now() - start < 260);
  return [...heights];
}

it.each([320, 390, 1440])(
  "unfolds and refolds each reading insert without crowding its summary at %i",
  async (width) => {
    await page.viewport(width, 844);
    const cleanup = mount(
      <>
        <ShowHero
          show={show}
          next={undefined}
          today="2026-12-14"
          pending={false}
          saving={false}
          onWatch={vi.fn()}
        />
        <SeriesFacts info={info} heading={info.title} showYear />
        <PickNote card={card} reason="" />
      </>,
    );
    try {
      await document.fonts.ready;
      const inserts = document.querySelectorAll("details");
      expect(inserts).toHaveLength(3);
      for (const insert of inserts) {
        const summary = insert.querySelector("summary");
        if (!summary) throw Error("Missing disclosure label");
        summary.focus();
        const closed = insert.offsetHeight;
        expect(summary.offsetHeight).toBeGreaterThanOrEqual(44);
        expect(summary.scrollWidth).toBeLessThanOrEqual(summary.clientWidth);
        const opening = await turn(insert, summary);
        expect(insert.open).toBe(true);
        const open = insert.offsetHeight;
        const closing = await turn(insert, summary);
        expect(insert.open).toBe(false);
        expect(insert.offsetHeight).toBe(closed);
        expect(document.activeElement).toBe(summary);
        for (const heights of [opening, closing]) {
          expect(heights.some((height) => height > closed && height < open)).toBe(true);
        }
        expect(
          summary.querySelector('svg[aria-hidden="true"]')?.getBoundingClientRect().width,
        ).toBeGreaterThan(16);
      }
    } finally {
      cleanup();
    }
  },
);
