import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fan } from "./credit-fixture";
import { mount } from "../show/components/catalog-fixture";
import { DiscoverPage } from "./DiscoverPage";
import type { DiscoverCard } from "./types";
import "../../ui/tokens.css";
import { Shell } from "../../ui/shell";

const wild: DiscoverCard = {
  ...fan,
  id: 14,
  tmdbId: 344,
  title: "Short Circuit",
  wildcard: true,
  why: "A wildcard · 83% on AniList",
};
let cleanup: () => void;

function open(cards: DiscoverCard[]) {
  const add = vi.fn().mockResolvedValue({ inserted: true });
  const dismiss = vi.fn().mockResolvedValue(undefined);
  cleanup = mount(
    <DiscoverPage
      data={{ season: "Fall", nextSeason: "Winter", picks: cards, sequels: [], upcoming: [] }}
      add={add}
      dismiss={dismiss}
    />,
  );
  return { add, dismiss };
}
afterEach(() => {
  cleanup();
});

it.each([320, 390, 1440])(
  "opens and folds the wildcard with no tracking and all controls available at %i",
  async (width) => {
    await page.viewport(width, 844);
    const { add, dismiss } = open([fan, wild]);
    const card = page.getByRole("article").nth(1);
    const note = card.getByText("Wildcard", { exact: true });
    await expect.element(note).toBeVisible();
    const toggle = card.getByLabelText("Wildcard for variety. How was it picked?");
    await expect.element(toggle, { timeout: 400 }).toBeVisible();
    const details = card.getByText(/break ties/);
    const hide = card.getByRole("button", { name: "Not interested in Short Circuit" });
    await expect.element(card.getByRole("link", { name: wild.title })).toBeVisible();
    await expect.element(card.getByRole("button", { name: "Add Short Circuit" })).toBeEnabled();
    await expect.element(hide).toBeEnabled();
    await expect.element(details).not.toBeVisible();
    expect(toggle.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    toggle.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(details).toBeVisible();
    expect(details.element().textContent).toMatch(/negative feedback/);
    expect(card.element().textContent.match(/83% on AniList/g)).toHaveLength(1);
    expect(card.element().scrollWidth).toBeLessThanOrEqual(card.element().clientWidth);
    expect(document.body.scrollWidth).toBeLessThanOrEqual(width);
    expect(card.getByRole("link").all()).toHaveLength(1);
    await userEvent.keyboard(" ");
    await expect.element(details).not.toBeVisible();
    await expect.element(toggle).toHaveFocus();
    expect(add).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
    await hide.click();
    expect(dismiss).toHaveBeenCalledExactlyOnceWith(14, 344);
  },
);

it("links the named source alone and leaves unsupported reasons as plain text", async () => {
  const { add, dismiss } = open([
    fan,
    { ...fan, id: 12, title: "Glow", why: "Sequel to Moss" },
    { ...fan, id: 13, title: "Cloud", why: "Your library favours Amber" },
    { ...fan, id: 14, title: "Ember", why: "Sequel to Amber" },
  ]);
  const link = page.getByRole("link", { name: /Recommended by fans of Amber/ });
  await expect.element(link, { timeout: 400 }).toHaveAttribute("href", "/show/112");
  expect(page.getByRole("article").nth(1).getByRole("link").all()).toHaveLength(1);
  expect(page.getByRole("article").nth(2).getByRole("link").all()).toHaveLength(1);
  await expect
    .element(page.getByRole("link", { name: "Sequel to Amber" }))
    .toHaveAttribute("href", "/show/112");
  expect(link.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  expect(add).not.toHaveBeenCalled();
  expect(dismiss).not.toHaveBeenCalled();
});

it("prints ambiguous credits without a false keyboard stop and keeps the right sequel", async () => {
  await page.viewport(360, 800);
  const root = document.documentElement;
  const previous = root.style.fontSize;
  root.style.fontSize = "200%";
  try {
    const title = "The Lighthouse Beyond the Sea (2018)";
    const source = { tmdbId: 112, title, ambiguous: true } as const;
    const pick = { ...fan, source, why: "Recommended by fans of " + title };
    const sequel = {
      ...fan,
      id: 12,
      tmdbId: 312,
      title: "After Rain",
      source,
      why: "Sequel to " + title,
    };
    const other = {
      ...sequel,
      id: 13,
      tmdbId: 313,
      title: "Other sequel",
      source: { ...source, tmdbId: 113 },
    };
    const dismiss = vi.fn().mockResolvedValue(undefined);
    cleanup = mount(
      <DiscoverPage
        data={{
          season: "Fall",
          nextSeason: "Winter",
          picks: [pick],
          sequels: [sequel, other],
          upcoming: [],
        }}
        eligibility={{ tracked: [112, 113], dropped: [113], dismissed: [] }}
        add={vi.fn()}
        dismiss={dismiss}
      />,
    );
    await document.fonts.ready;
    expect(page.getByRole("link", { name: other.title }).all()).toHaveLength(0);
    for (const card of [sequel, pick]) {
      expect(page.getByRole("link", { name: card.why }).all()).toHaveLength(0);
      const note = page.getByText(card.why, { exact: true }).element();
      expect(note).toBeVisible();
      expect(note.querySelector("svg")).toBeNull();
      expect(getComputedStyle(note).textDecorationLine).toBe("none");
      expect(note.scrollWidth).toBeLessThanOrEqual(note.clientWidth);
      page.getByRole("link", { name: card.title }).element().focus();
      await userEvent.keyboard("{Tab}");
      await expect.element(page.getByRole("button", { name: "Add " + card.title })).toHaveFocus();
      await userEvent.keyboard("{Tab}");
      await expect
        .element(page.getByRole("button", { name: "Not interested in " + card.title }))
        .toHaveFocus();
    }
    expect(document.body.scrollWidth).toBeLessThanOrEqual(360);
    await userEvent.keyboard("{Enter}");
    expect(dismiss).toHaveBeenCalledExactlyOnceWith(pick.id, pick.tmdbId);
  } finally {
    root.style.fontSize = previous;
  }
});

it("does not claim a score or personal affinity for an unrated wildcard", async () => {
  const { add } = open([{ ...wild, score: null, why: "A wildcard among popular releases" }]);
  await page.getByLabelText("Wildcard for variety. How was it picked?").click({ timeout: 500 });
  const card = page.getByRole("article");
  expect(card.element().textContent).not.toMatch(/%|favourite|Your library favours/);
  await expect.element(card.getByText(/popularity/i)).toBeVisible();
  await card.getByRole("button", { name: "Add Short Circuit" }).click();
  expect(add).toHaveBeenCalledExactlyOnceWith(344, 14);
});

it.each([360, 800])(
  "reveals both wildcard genres without moving any decision at %i",
  async (width) => {
    await page.viewport(width, width === 360 ? 800 : 360);
    const root = document.documentElement;
    const previous = root.style.fontSize;
    root.style.fontSize = "200%";
    try {
      const contrast = { familiar: "Mystery", different: "Slice of Life" };
      const { add, dismiss } = open([{ ...wild, genres: ["Mystery", "Slice of Life"], contrast }]);
      const toggle = page.getByLabelText("Wildcard for variety. How was it picked?");
      const match = page.getByRole("article").getByText("Mystery", { exact: true });
      const difference = page.getByRole("article").getByText("Slice of Life", { exact: true });
      await document.fonts.ready;
      toggle.element().focus();
      const card = page.getByRole("article").element();
      const actions = () =>
        Array.from(
          card.querySelectorAll("button"),
          (b) => b.getBoundingClientRect().top - card.getBoundingClientRect().top,
        );
      const before = actions();
      await userEvent.keyboard("{Enter}");
      await expect.element(match, { timeout: 800 }).toBeVisible();
      await expect.element(difference).toBeVisible();
      expect(match.element().previousElementSibling).toHaveTextContent("Genre match");
      expect(difference.element().previousElementSibling).toHaveTextContent("No signal yet");
      expect(card.textContent).not.toContain("Amber");
      expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
      expect(actions()).toEqual(before);
      await userEvent.keyboard(" ");
      await expect.element(match).not.toBeVisible();
      await expect.element(toggle).toHaveFocus();
      expect(actions()).toEqual(before);
      expect(add).not.toHaveBeenCalled();
      expect(dismiss).not.toHaveBeenCalled();
    } finally {
      root.style.fontSize = previous;
    }
  },
);

it.each([320, 390, 1440])(
  "points to the source in one legible keyboard target at %i px",
  async (width) => {
    await page.viewport(width, 844);
    const title = "The Lighthouse Beyond the Sea of Thousands of Stars (2018)";
    const name = "Recommended by fans of " + title;
    const { add, dismiss } = open([{ ...fan, why: name, source: { title, tmdbId: 112 } }]);
    const link = page.getByRole("link", { name, exact: true });
    await expect.element(link).toHaveAttribute("href", "/show/112");
    const ticket = link.element();
    const label = link.getByText(title, { exact: true }).element();
    await document.fonts.ready;
    const icons = ticket.querySelectorAll('svg[aria-hidden="true"]');
    expect(icons.length).toBe(2);
    const stamp = icons.item(0);
    const ink = getComputedStyle(stamp).color;
    await link.hover();
    const check = () => {
      expect(getComputedStyle(stamp).color).toBe(ink);
      expect(getComputedStyle(ticket).textDecorationLine).toBe("none");
      expect(getComputedStyle(label).textDecorationLine).toBe("none");
      const target = ticket.getBoundingClientRect();
      expect(target.height).toBeGreaterThanOrEqual(44);
      expect(target.right).toBeLessThanOrEqual(width);
      expect(ticket.scrollWidth).toBeLessThanOrEqual(ticket.clientWidth);
      const box = label.getBoundingClientRect();
      expect(
        ticket.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
      ).toBe(true);
    };
    check();
    await page.getByRole("link", { name: fan.title }).hover();
    page.getByRole("link", { name: fan.title }).element().focus();
    await userEvent.keyboard("{Tab}");
    await expect.element(link).toHaveFocus();
    check();
    expect(add).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
  },
);

it.each([320, 390, 1440])(
  "keeps every wildcard action in place during the reveal and return at %i",
  async (width) => {
    await page.viewport(width, 844);
    const { add, dismiss } = open([fan, { ...wild, trailer: "https://example.invalid" }]);
    const card = page.getByRole("article").nth(1);
    const toggle = card.getByLabelText("Wildcard for variety. How was it picked?");
    await document.fonts.ready;
    toggle.element().focus();
    const buttons = card.getByRole("button").all();
    expect(buttons).toHaveLength(3);
    const positions = () =>
      buttons.map(
        (button) =>
          button.element().getBoundingClientRect().top - card.element().getBoundingClientRect().top,
      );
    const start = positions();
    for (const key of ["{Enter}", " "]) {
      await userEvent.keyboard(key);
      const end = performance.now() + 250;
      do {
        await new Promise(requestAnimationFrame);
        expect(positions()).toEqual(start);
      } while (performance.now() < end);
      await expect.element(toggle).toHaveFocus();
    }
    expect(add).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
  },
);

it("does not offer a destination when the source is missing an id or a title", async () => {
  open([
    { ...fan, source: { title: "Amber", tmdbId: 0 } },
    { ...fan, id: 17, why: "Sequel to  ", source: { title: " ", tmdbId: 112 } },
  ]);
  expect(page.getByRole("link", { name: /Recommended by fans|Sequel to/ }).all()).toHaveLength(0);
  await expect.element(page.getByText(fan.why, { exact: true })).toBeVisible();
});

it("does not move a neighboring decision across the desk", async () => {
  await page.viewport(1440, 900);
  open([fan, wild, { ...fan, id: 99, title: "Across the Field" }]);
  await document.fonts.ready;
  const action = page.getByRole("button", { name: "Add Across the Field" }).element();
  const card = page.getByRole("article").nth(2).element();
  const start = action.getBoundingClientRect().top - card.getBoundingClientRect().top;
  const toggle = page.getByLabelText("Wildcard for variety. How was it picked?");
  await toggle.click();
  await expect.element(page.getByText(/break ties/)).toBeVisible();
  expect(action.getBoundingClientRect().top - card.getBoundingClientRect().top).toBe(start);
});

it.each([320, 390])("keeps keyboard decisions above the tabs at %i", async (width) => {
  await page.viewport(width, width === 320 ? 568 : 844);
  const picks = [fan, wild, { ...fan, id: 8, tmdbId: 88, title: "Falling Stars" }];
  cleanup = mount(
    <Shell path="/discover" date="2026-12-14">
      <DiscoverPage
        data={{ season: "Fall", nextSeason: "Winter", picks, sequels: [], upcoming: [] }}
        add={vi.fn()}
        dismiss={vi.fn()}
      />
    </Shell>,
  );
  await document.fonts.ready;
  const nav = page.getByRole("navigation", { name: "Primary" }).element();
  const card = page.getByRole("article").nth(1).element();
  const title = page.getByRole("link", { name: wild.title }).element();
  title.focus();
  const toggle = card.querySelector("summary");
  if (!toggle) throw Error("Missing wildcard");
  for (let i = 0; i < 8; i++) {
    const current = document.activeElement;
    if (!current || !card.contains(current)) throw Error("Lost focus before the wildcard");
    current.scrollIntoView({ block: "end" });
    const box = current.getBoundingClientRect();
    expect(box.bottom).toBeLessThanOrEqual(nav.getBoundingClientRect().top);
    if (current === toggle) return;
    await userEvent.keyboard("{Tab}");
  }
  throw Error("Wildcard unreachable");
});

it("keeps dismissal inside each landscape card at double text size", async () => {
  await page.viewport(568, 320);
  const root = document.documentElement;
  const previous = root.style.fontSize;
  root.style.fontSize = "200%";
  try {
    open([fan, wild, { ...fan, id: 44, tmdbId: 511, title: "New City" }]);
    await document.fonts.ready;
    for (const button of page.getByRole("button", { name: /^Not interested in/ }).elements()) {
      const card = button.closest("article");
      if (!card) throw Error("Missing decision card");
      expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(
        card.getBoundingClientRect().right,
      );
      expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth);
    }
  } finally {
    root.style.fontSize = previous;
  }
});
