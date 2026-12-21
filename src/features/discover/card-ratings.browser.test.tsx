import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { Rating } from "../../integrations/mal/client";
import { deferred } from "../../tests/deferred";
import { mount } from "../show/components/catalog-fixture";
import { DiscoverPage } from "./DiscoverPage";
import { fan } from "./credit-fixture";
import type { DiscoverCard } from "./types";
import "../../ui/tokens.css";

function edition(id: number): DiscoverCard {
  return {
    ...fan,
    id,
    tmdbId: id + 300,
    ratingKey: String(id).repeat(64),
    title: fan.title + " " + String(id),
  };
}
const verified = { id: 52, mean: 8.03, votes: 16423 };
const score = /8\.03\/10.*(?:MyAnimeList|MAL)/;
let cleanup: () => void;
afterEach(() => {
  cleanup();
  window.scrollTo({ top: 0, behavior: "instant" });
});

it("checks each shelf when visible and shares a single result per edition", async () => {
  await page.viewport(360, 640);
  const read = vi.fn((id: number) => Promise.resolve({ ...verified, id }));
  const earlier = [edition(3)];
  cleanup = mount(
    <DiscoverPage
      data={{
        season: "Fall",
        nextSeason: "Winter",
        sequels: [{ ...edition(1), inLibrary: true }],
        picks: [edition(2)],
        upcoming: [edition(4)],
      }}
      loadArchive={() => Promise.resolve(earlier)}
      initialArchive={earlier}
      rate={read}
      add={vi.fn()}
      dismiss={vi.fn()}
    />,
  );
  const articles = page.getByRole("article");
  for (const i of [0, 1, 2, 3]) {
    const card = articles.nth(i);
    card.element().scrollIntoView({ block: "center", behavior: "instant" });
    await expect.poll(() => card.element().textContent, { timeout: 1500 }).toMatch(score);
    expect(card.element().textContent).not.toContain("AniList");
    const link = card.getByRole("link", { name: /8\.03.*MyAnimeList/ });
    expect(link.element().getAttribute("href")).toBe(
      "https://myanimelist.net/anime/" + String(i + 1),
    );
    if (i === 0) expect(read.mock.calls.map(([id]) => id)).not.toContain(4);
  }
  articles.nth(0).element().scrollIntoView({ block: "center", behavior: "instant" });
  await new Promise(requestAnimationFrame);
  expect(articles.nth(0).element().textContent).toMatch(score);
  // Two cards can intersect the viewport in either callback order.
  expect(read.mock.calls.map(([id]) => id).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
});

it.each([100, 200])(
  "keeps the action row steady as an eligible score arrives at %i percent text",
  async (scale) => {
    await page.viewport(360, 800);
    const style = document.documentElement.style;
    const original = style.fontSize;
    style.fontSize = String(scale) + "%";
    const wait = deferred<Rating>();
    const read = vi.fn(() => wait.promise);
    const item = edition(1);
    cleanup = mount(
      <DiscoverPage
        data={{ season: "Fall", nextSeason: "Winter", sequels: [], picks: [item], upcoming: [] }}
        rate={read}
        add={vi.fn()}
        dismiss={vi.fn()}
      />,
    );
    try {
      const add = page.getByRole("button", { name: "Add " + item.title });
      add.element().scrollIntoView({ block: "center", behavior: "instant" });
      await document.fonts.ready;
      await expect.poll(() => read.mock.calls.length, { timeout: 1500 }).toBe(1);
      const card = page.getByRole("article");
      expect(card.element().textContent).toContain("83% on AniList");
      const before = add.element().getBoundingClientRect();
      wait.resolve(verified);
      await expect.poll(() => card.element().textContent, { timeout: 1500 }).toMatch(score);
      const after = add.element().getBoundingClientRect();
      expect(after.top).toBeCloseTo(before.top);
      expect(after.left).toBeCloseTo(before.left);
      expect(card.element().scrollWidth).toBeLessThanOrEqual(card.element().clientWidth);
      expect(card.element().textContent).not.toContain("AniList");
    } finally {
      style.fontSize = original;
    }
  },
);
