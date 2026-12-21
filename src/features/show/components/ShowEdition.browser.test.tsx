import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { deferred } from "../../../tests/deferred";
import { episode, mount, series } from "./catalog-fixture";
import { ShowPage } from "./ShowPage";
import "../../../ui/tokens.css";

const show = series("A Season of Flowers", {
  episodes: [episode(1), episode(2, { seasonNumber: 2 }), episode(3, { seasonNumber: 0 })],
});
const edition = { score: 76, rating: { id: 123, mean: 8.24, votes: 1234567 }, nudity: true };
const mal = page.getByRole("link", { name: /MyAnimeList/ });
const advisory = page.getByText(/18\+.*Nudity/);
const season2 = page.getByRole("button", { name: /^Season 2 / });
let cleanup: () => void;
afterEach(() => {
  cleanup();
});

it.each([
  [320, 100],
  [360, 100],
  [390, 100],
  [360, 200],
  [1280, 100],
])(
  "keeps controls still while the season score and advisory arrive at %i px and %i percent",
  async (width, scale) => {
    await page.viewport(width, 800);
    const root = document.documentElement;
    const original = root.style.fontSize;
    root.style.fontSize = String(scale) + "%";
    const result = deferred<typeof edition>();
    const read = vi.fn(() => result.promise);
    cleanup = mount(<ShowPage show={show} onChange={vi.fn()} readEdition={read} />);
    try {
      await document.fonts.ready;
      expect(read).toHaveBeenCalledExactlyOnceWith(show.tmdbId, 1);
      const watch = page.getByRole("button", { name: /^Next episode/ });
      const y = watch.element().getBoundingClientRect().top;
      await expect.element(page.getByText(/Checking edition/)).toBeVisible();
      result.resolve(edition);
      await expect.element(mal).toBeVisible();
      expect(mal.element().textContent).toContain("8.24/10");
      expect(mal.element().getAttribute("href")).toMatch(/\/anime\/123$/);
      await expect.element(page.getByText("1,234,567 votes")).toBeVisible();
      await expect.element(advisory).toBeVisible();
      expect(document.body.innerText).not.toContain("AniList");
      expect(watch.element().getBoundingClientRect().top).toBeCloseTo(y);
      expect(root.scrollWidth).toBeLessThanOrEqual(width);
    } finally {
      root.style.fontSize = original;
    }
  },
);

it("ignores late scores and warnings after selecting a different season", async () => {
  const first = deferred<typeof edition>();
  const read = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue({ rating: null, score: 69, nudity: false });
  cleanup = mount(<ShowPage show={show} onChange={vi.fn()} readEdition={read} />);
  await season2.click();
  expect(read).toHaveBeenLastCalledWith(show.tmdbId, 2);
  first.resolve(edition);
  await expect.element(page.getByText("69% on AniList")).toBeVisible();
  expect(mal.all()).toHaveLength(0);
  expect(advisory.all()).toHaveLength(0);
});

it("clears the old edition when a season is unavailable and never guesses for specials", async () => {
  const read = vi.fn().mockResolvedValueOnce(edition).mockRejectedValueOnce(Error("offline"));
  cleanup = mount(<ShowPage show={show} onChange={vi.fn()} readEdition={read} />);
  await expect.element(mal).toBeVisible();
  await season2.click();
  await expect.element(page.getByText("Rating unavailable")).toBeVisible();
  expect(advisory.all()).toHaveLength(0);
  expect(mal.all()).toHaveLength(0);
  await page.getByRole("button", { name: /^Specials / }).click();
  expect(read).toHaveBeenCalledTimes(2);
});

it("does not infer a nudity advisory from an unrelated genre", async () => {
  const read = vi.fn().mockResolvedValue({ score: 84, rating: null, nudity: false });
  cleanup = mount(
    <ShowPage show={{ ...show, genres: ["Ecchi"] }} onChange={vi.fn()} readEdition={read} />,
  );
  await expect.element(page.getByText("84% on AniList")).toBeVisible();
  expect(advisory.all()).toHaveLength(0);
});
