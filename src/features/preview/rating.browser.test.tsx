import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DiscoverPage } from "../discover/DiscoverPage";
import type { DiscoverCard } from "../discover/types";
import type { Rating } from "../../integrations/mal/client";
import { deferred } from "../../tests/deferred";
import "../../ui/tokens.css";

const pick: DiscoverCard = {
  id: 13,
  tmdbId: 37,
  title: "Rainfall Part 2",
  poster: null,
  banner: null,
  trailer: null,
  genres: ["Mystery"],
  services: [],
  premiere: "2 Oct 2026",
  score: 82,
  why: "Your library favours Mystery",
  wildcard: false,
  inLibrary: false,
  ratingKey: "a".repeat(64),
};
const titleLink = page.getByRole("link", { name: pick.title, exact: true });
const story = page.getByRole("dialog", { name: pick.title });
let cleanup: () => void;
function mount(rate: (id: number, tv: number, key: string) => Promise<Rating | null>, card = pick) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const add = vi.fn().mockResolvedValue(undefined);
  function render(next: DiscoverCard) {
    flushSync(() => {
      root.render(
        <DiscoverPage
          data={{ picks: [next], upcoming: [], sequels: [], season: "Fall", nextSeason: "Winter" }}
          add={add}
          dismiss={vi.fn()}
          rate={rate}
        />,
      );
    });
  }
  render(card);
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  return { render, add };
}
afterEach(() => {
  cleanup();
  history.replaceState(null, "", location.pathname + location.search);
});

it.each([390, 1440])(
  "shares a single visible edition lookup with the story at %i px",
  async (width) => {
    await page.viewport(width, 844);
    let resolve!: (value: Rating) => void;
    const wait = new Promise<Rating>((done) => {
      resolve = done;
    });
    const read = vi.fn(() => wait);
    const { add } = mount(read);
    await expect.poll(() => read.mock.calls.length, { timeout: 1000 }).toBe(1);
    await titleLink.click();
    await expect.element(story).toBeVisible();
    expect(read).toHaveBeenCalledExactlyOnceWith(13, 37, pick.ratingKey);
    expect(story.element().textContent).toContain("82% on AniList");
    await expect.element(page.getByRole("button", { name: "Plan series" })).toBeEnabled();
    const ink = vi.fn();
    story.element().addEventListener("animationstart", (event) => {
      if (event.target instanceof Element && event.target.closest(".release-rating a")) ink();
    });
    resolve({ id: 52, mean: 8.03, votes: 16423 });
    const link = story.getByRole("link", { name: /8.03.*MyAnimeList/ });
    await expect.element(link).toHaveAttribute("href", "https://myanimelist.net/anime/52");
    await expect.element(story.getByText("16,423 votes")).toBeVisible();
    await expect.poll(() => ink.mock.calls.length, { timeout: 750 }).toBeGreaterThan(0);
    expect(story.element().textContent).not.toContain("AniList");
    expect(story.element().textContent).toContain(pick.why);
    expect(story.element().scrollWidth).toBeLessThanOrEqual(story.element().clientWidth);
    await page.getByRole("button", { name: "Plan series" }).click();
    expect(add).toHaveBeenCalledWith(37, 13);
  },
);

it("stays actionable with one labeled fallback on a failed request", async () => {
  const { add } = mount(() => Promise.reject(Error("offline")), {
    ...pick,
    why: "A wildcard · 82% on AniList",
  });
  await titleLink.click();
  await expect.element(story).toBeVisible();
  expect(story.element().textContent.match(/82% on AniList/g)).toHaveLength(1);
  expect(story.element().textContent).not.toContain("MyAnimeList");
  await page.getByRole("button", { name: "Plan series" }).click();
  expect(add).toHaveBeenCalledOnce();
});

it.each([82, null])("settles an unverified card with catalog score %s", async (score) => {
  const read = vi.fn(() => Promise.resolve(null));
  mount(read, { ...pick, score });
  const card = page.getByRole("article");
  await expect.poll(() => read.mock.calls.length, { timeout: 1500 }).toBe(1);
  await expect.poll(() => card.element().textContent).not.toContain("Checking");
  expect(card.element().textContent).toContain(score ? "82% on AniList" : "Rating unavailable");
  expect(card.getByRole("link", { name: /MyAnimeList/ }).all()).toHaveLength(0);
});

it("warns on the card and story until the nudity evidence is withdrawn", async () => {
  const flagged = { ...pick, nudity: true } as const;
  const { render } = mount(() => Promise.resolve(null), flagged);
  const warning = "18+ · Nudity";
  const card = page.getByRole("article");
  await expect.element(card.getByText(warning), { timeout: 1000 }).toBeVisible();
  await titleLink.click();
  await expect.element(story).toBeVisible();
  await expect.element(story.getByText(warning), { timeout: 1000 }).toBeVisible();
  render(pick);
  expect(story.element().textContent).not.toContain(warning);
  await userEvent.keyboard("{Escape}");
  await expect.element(story).not.toBeInTheDocument();
  expect(card.element().textContent).not.toContain(warning);
});

it("uses explicit nudity evidence even on an unrated Ecchi card", async () => {
  const unrated = { ...pick, score: null, genres: ["Ecchi"] };
  const { render } = mount(() => Promise.resolve(null), unrated);
  const card = page.getByRole("article");
  await expect.element(card.getByText("Rating unavailable")).toBeVisible();
  expect(card.element().textContent).not.toContain("18+");
  render({ ...unrated, nudity: true });
  await expect.element(card.getByText("18+ · Nudity"), { timeout: 1000 }).toBeVisible();
});

it("shows a recovered story score on the card after closing", async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValue({ id: 52, mean: 8.03, votes: 21 });
  mount(read);
  const article = page.getByRole("article");
  await expect.poll(() => read.mock.calls.length).toBe(1);
  await expect.poll(() => article.element().textContent).not.toContain("Checking");
  expect(article.element().textContent).toContain("82% on AniList");
  await titleLink.click();
  await expect.element(story.getByRole("link", { name: /8\.03.*MyAnimeList/ })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(story).not.toBeInTheDocument();
  await expect
    .element(article.getByRole("link", { name: /8\.03.*MyAnimeList/ }), { timeout: 1000 })
    .toBeVisible();
  expect(read).toHaveBeenCalledTimes(2);
});

it("returns focus to the card title when its score link is withdrawn", async () => {
  const { render } = mount(() => Promise.resolve({ id: 52, mean: 8.03, votes: 21 }));
  const source = page.getByRole("article").getByRole("link", { name: /8\.03.*MyAnimeList/ });
  await expect.element(source).toBeVisible();
  source.element().focus();
  await expect.element(source).toHaveFocus();
  const withdrawn = { ...pick };
  delete withdrawn.ratingKey;
  render(withdrawn);
  await expect.element(source).not.toBeInTheDocument();
  await expect.element(titleLink, { timeout: 750 }).toHaveFocus();
});

it("does not query when eligibility is absent", async () => {
  const read = vi.fn(() => Promise.resolve(null));
  const card = { ...pick, score: null };
  delete card.ratingKey;
  mount(read, card);
  await expect
    .element(page.getByRole("article").getByText("Rating unavailable"), { timeout: 1000 })
    .toBeVisible();
  await titleLink.click();
  await expect.element(story).toBeVisible();
  expect(read).not.toHaveBeenCalled();
  await expect.element(story.getByText("Rating unavailable")).toBeVisible();
  expect(story.element().textContent).not.toMatch(/AniList|MyAnimeList/);
  await userEvent.keyboard("{Escape}");
});

it.each([
  [320, 82, { id: 52, mean: 10, votes: 1234567 }],
  [320, 82, { id: 52, mean: 8.03, votes: 16423 }],
  [390, 82, { id: 52, mean: 8.03, votes: 16423 }],
  [1440, 82, { id: 52, mean: 8.03, votes: 16423 }],
  [320, null, { id: 52, mean: 10, votes: 1234567 }],
  [320, null, null],
  [390, 82, null],
  [1440, null, null],
] as const)(
  "keeps Plan series under the same pointer at %ipx with score %s and result %j",
  async (width, score, rating) => {
    await page.viewport(width, 844);
    let resolve!: (value: Rating | null) => void;
    const wait = new Promise<Rating | null>((done) => {
      resolve = done;
    });
    const { add } = mount(() => wait, { ...pick, score });
    await titleLink.click();
    const checking = story.getByText("Checking edition…");
    await expect.element(checking).toBeVisible();
    await document.fonts.ready;
    const plan = story.getByRole("button", { name: "Plan series" });
    const button = plan.element();
    const { x, y, width: w, height: h } = button.getBoundingClientRect();
    resolve(rating);
    await expect.element(checking).not.toBeInTheDocument();
    const after = button.getBoundingClientRect();
    expect(after.y).toBeCloseTo(y);
    expect(after.x).toBeCloseTo(x);
    const target = document.elementFromPoint(x + w / 2, y + h / 2);
    expect(target).toBe(button);
    await plan.click();
    expect(add).toHaveBeenCalledWith(37, 13);
  },
);

it.each([{ disable: true }, { tmdbId: 44 }])(
  "drops a settled score immediately when an open story changes to %j",
  async (change) => {
    const old = { id: 52, mean: 8.03, votes: 21 };
    let resolve!: (value: Rating) => void;
    const pending = new Promise<Rating>((done) => {
      resolve = done;
    });
    const read = vi
      .fn<(id: number, tv: number, key: string) => Promise<Rating | null>>()
      .mockResolvedValueOnce(old)
      .mockReturnValue(pending);
    const { render } = mount(read);
    await titleLink.click();
    const previous = story.getByRole("link", { name: /8.03.*MyAnimeList/ });
    await expect.element(previous).toBeVisible();
    const updated = { ...pick };
    if ("disable" in change) delete updated.ratingKey;
    else updated.tmdbId = change.tmdbId;
    render(updated);
    expect(story.element().textContent).toContain("82% on AniList");
    expect(story.element().textContent).not.toContain("21 votes");
    expect(previous.all()).toHaveLength(0);
    if ("disable" in change) {
      expect(read).toHaveBeenCalledOnce();
      expect(story.element().textContent).not.toContain("Checking edition");
      render(pick);
    }
    await expect.element(story.getByText("Checking edition…")).toBeVisible();
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith(pick.id, change.tmdbId ?? pick.tmdbId, pick.ratingKey);
    resolve({ id: 60, mean: 7.95, votes: 31 });
    await expect
      .element(story.getByRole("link", { name: /7.95.*MyAnimeList/ }))
      .toHaveAttribute("href", "https://myanimelist.net/anime/60");
  },
);

it("drops the previous score when a release changes under the same catalog and TV IDs", async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce({ id: 52, mean: 8.03, votes: 21 })
    .mockResolvedValueOnce({ id: 60, mean: 7.95, votes: 31 });
  const { render } = mount(read, { ...pick, ratingKey: "a".repeat(64) });
  await titleLink.click();
  const previous = story.getByRole("link", { name: /8.03.*MyAnimeList/ });
  await expect.element(previous).toBeVisible();
  render({ ...pick, ratingKey: "b".repeat(64) });
  expect(previous.all()).toHaveLength(0);
  await expect
    .element(story.getByRole("link", { name: /7.95.*MyAnimeList/ }))
    .toHaveAttribute("href", "https://myanimelist.net/anime/60");
  expect(read).toHaveBeenLastCalledWith(pick.id, pick.tmdbId, "b".repeat(64));
});

it.each([
  [320, 680],
  [360, 800],
  [390, 844],
  [568, 320],
  [800, 360],
] as const)(
  "keeps Plan steady and the focused score clear of the header on %i×%i at 200% text",
  async (width, height) => {
    await page.viewport(width, height);
    let resolve!: (value: Rating) => void;
    const promise = new Promise<Rating>((done) => {
      resolve = done;
    });
    mount(() => promise);
    document.documentElement.style.fontSize = "200%";
    try {
      await titleLink.click();
      await expect.element(story.getByText("Checking edition…")).toBeVisible();
      await document.fonts.ready;
      const plan = story.getByRole("button", { name: "Plan series" });
      await userEvent.tab();
      await expect.element(plan).toHaveFocus();
      const before = plan.element().getBoundingClientRect();
      resolve({ id: 52, mean: 10, votes: 1234567 });
      const link = story.getByRole("link", { name: /10.00.*MyAnimeList/ });
      await expect.element(link).toBeVisible();
      await new Promise(requestAnimationFrame);
      expect(plan.element().getBoundingClientRect().top).toBeCloseTo(before.top);
      expect(story.element().scrollWidth).toBeLessThanOrEqual(story.element().clientWidth);
      await userEvent.tab({ shift: true });
      await expect.element(link).toHaveFocus();
      const box = link.element().getBoundingClientRect();
      const header = story.getByRole("button", { name: "Close" }).element().parentElement;
      if (!header) throw Error("Missing story header");
      expect(box.top).toBeGreaterThanOrEqual(header.getBoundingClientRect().bottom);
      expect(box.bottom).toBeLessThanOrEqual(story.element().getBoundingClientRect().bottom);
    } finally {
      document.documentElement.style.removeProperty("font-size");
    }
  },
);

it.each(["correct", "withdraw", "keep Plan", "tab away"])(
  "preserves keyboard focus when a rating changes (%s)",
  async (action) => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({ id: 52, mean: 8.03, votes: 21 })
      .mockResolvedValue(null);
    const { render } = mount(read);
    await titleLink.click();
    const link = story.getByRole("link", { name: /8.03.*MyAnimeList/ });
    await expect.element(link).toBeVisible();
    const plan = story.getByRole("button", { name: "Plan series" });
    if (action === "keep Plan") plan.element().focus();
    else link.element().focus();
    const newCard: DiscoverCard = { ...pick, ratingKey: "b".repeat(64) };
    if (action === "withdraw") delete newCard.ratingKey;
    render(newCard);
    if (action === "tab away") plan.element().focus();
    await expect.element(link).not.toBeInTheDocument();
    const expected =
      action === "correct" || action === "withdraw"
        ? story.getByRole("button", { name: "Close", exact: true })
        : plan;
    await expect.element(expected, { timeout: 500 }).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(titleLink).toHaveFocus();
  },
);

it.each([
  [100, 82],
  [200, 82],
  [200, null],
] as const)(
  "keeps Plan in place when eligibility is withdrawn at %i percent text with score %s",
  async (scale, score) => {
    await page.viewport(360, 800);
    const pending = deferred<Rating>();
    const card = { ...pick, score };
    const { render, add } = mount(() => pending.promise, card);
    const style = document.documentElement.style;
    const original = style.fontSize;
    style.fontSize = String(scale) + "%";
    try {
      await titleLink.click();
      await expect.element(story.getByText("Checking edition…")).toBeVisible();
      await document.fonts.ready;
      await userEvent.tab();
      const plan = story.getByRole("button", { name: "Plan series" });
      await expect.element(plan).toHaveFocus();
      const { x, y, width, height } = plan.element().getBoundingClientRect();
      const updated = { ...card };
      delete updated.ratingKey;
      render(updated);
      pending.resolve({ id: 52, mean: 8.03, votes: 21 });
      await new Promise(requestAnimationFrame);
      const button = plan.element();
      expect(button).toHaveFocus();
      expect(story.element().textContent).not.toMatch(/MyAnimeList|Checking edition|votes/);
      expect(story.element().textContent.includes("82% on AniList")).toBe(Boolean(score));
      expect(button.getBoundingClientRect().y).toBeCloseTo(y);
      expect(document.elementFromPoint(x + width / 2, y + height / 2)).toBe(button);
      expect(add).not.toHaveBeenCalled();
      await userEvent.keyboard("{Enter}");
      expect(add).toHaveBeenCalledExactlyOnceWith(37, 13);
    } finally {
      style.fontSize = original;
    }
  },
);

it("keeps a late rating slot only until the story closes", async () => {
  await page.viewport(360, 800);
  const compact = { ...pick, score: null };
  delete compact.ratingKey;
  const read = vi.fn().mockResolvedValue({ id: 52, mean: 8.03, votes: 21 });
  const { render } = mount(read, compact);
  await titleLink.click();
  await expect.element(story).toBeVisible();
  await document.fonts.ready;
  const plan = story.getByRole("button", { name: "Plan series" });
  const top = () => plan.element().getBoundingClientRect().top;
  const initial = top();
  expect(read).not.toHaveBeenCalled();
  render({ ...pick, score: null });
  const link = story.getByRole("link", { name: /8.03.*MyAnimeList/ });
  await expect.element(link).toBeVisible();
  const eligible = top();
  expect(eligible).toBeGreaterThan(initial);
  render(compact);
  expect(top()).toBeCloseTo(eligible);
  expect(link.all()).toHaveLength(0);
  await userEvent.keyboard("{Escape}");
  await expect.element(titleLink).toHaveFocus();
  await titleLink.click();
  await expect.element(story).toBeVisible();
  expect(top()).toBeCloseTo(initial);
  expect(read).toHaveBeenCalledOnce();
});
