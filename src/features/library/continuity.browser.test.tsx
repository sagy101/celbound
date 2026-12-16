import { afterEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cancelNextClick, expectFocusedLink, expectNativeClick } from "../../tests/compact-target";
import { Shell } from "../../ui/shell";
import { mount, series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
  window.scrollTo(0, 0);
});

const shows = Array.from({ length: 180 }, (_, n) => {
  const show = series(
    "Edition " + String(n).padStart(3, "0") + (n % 7 === 0 ? " and the Lost Lighthouse" : ""),
    {
      tmdbId: n + 1,
      status: n % 3 ? "watching" : "plan",
    },
  );
  return { show, facts: showFacts(show, "2026-12-13") };
});

const spines = page.getByRole("button", { name: "Spines" });
const posters = page.getByRole("button", { name: "Posters" });
const sort = page.getByLabelText("Sort by");
const status = page.getByLabelText("Show status");
const search = page.getByLabelText("Filter by title");

async function browse(width: number) {
  await page.viewport(width, 844);
  cleanup = mount(
    <Shell path="/library" date="2026-12-14">
      <Library shows={shows} />
    </Shell>,
  );
  await status.selectOptions("all");
  await document.fonts.ready;
  const grid = document.querySelector(".library-grid");
  if (!grid) throw Error("Missing collection");
  return grid;
}
function row(grid: Element, n: number) {
  const tile = grid.children[n];
  if (!tile) throw Error("Missing book");
  const top = tile.getBoundingClientRect().top;
  const first = Array.from(grid.children).find(
    (child) => child.getBoundingClientRect().top === top,
  );
  if (!first) throw Error("Missing first book in row");
  window.scrollBy(0, top - 140);
  return first;
}
function inView(book: Element) {
  const box = book.getBoundingClientRect();
  expect(box.top).toBeGreaterThanOrEqual(sort.element().getBoundingClientRect().bottom);
  expect(box.top).toBeLessThan(innerHeight - 120);
  const hit = document.elementFromPoint(box.left + 30, box.top + 30);
  expect(book.contains(hit)).toBe(true);
}

it.each([320, 390, 1440])(
  "keeps the same book and the controls visible across layout changes at %i",
  async (width) => {
    const grid = await browse(width);
    const tile = row(grid, 90);
    const start = scrollY;
    expect(start).toBeGreaterThan(2000);
    for (const control of [status, spines, search, sort]) {
      const box = control.element().getBoundingClientRect();
      expect.soft(box.top).toBeGreaterThanOrEqual(0);
      expect.soft(box.bottom).toBeLessThanOrEqual(130);
    }
    spines.element().focus({ preventScroll: true });
    await userEvent.keyboard("{Enter}");
    await expect.element(spines).toHaveAttribute("aria-pressed", "true");
    await expect.element(spines).toHaveFocus();
    inView(tile);
    await posters.click();
    expect(Math.abs(scrollY - start)).toBeLessThanOrEqual(1);
    inView(tile);
    await spines.click();
    const other = row(grid, 55);
    const second = scrollY;
    await posters.click();
    inView(other);
    await spines.click();
    inView(other);
    expect(Math.abs(scrollY - second)).toBeLessThanOrEqual(1);
    expect(document.body.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it("starts new results at the top while preserving the chosen layout", async () => {
  const grid = await browse(390);
  await spines.click();
  row(grid, 92);
  await status.selectOptions("plan");
  const first = grid.children[0];
  if (!first) throw Error("Missing first result");
  inView(first);
  row(grid, 38);
  await search.fill("edition 0");
  inView(first);
  row(grid, 24);
  await sort.selectOptions("name");
  inView(first);
  await expect.element(spines).toHaveAttribute("aria-pressed", "true");
});

it.each([320, 390, 1440])(
  "resumes from the controls by keyboard at %i without skipping earlier books",
  async (width) => {
    const grid = await browse(width);
    await status.selectOptions("watching");
    const tile = row(grid, 48);
    const title = tile.querySelector("h3")?.textContent;
    if (!title) throw Error("Missing retained title");
    spines.element().focus({ preventScroll: true });
    await userEvent.keyboard("{Enter}");
    const start = scrollY;
    const link = tile.querySelector("a");
    if (!link) throw Error("Missing retained link");
    expect(link.getAttribute("aria-current")).toBe("location");
    expect(getComputedStyle(link, "::after").backgroundColor).not.toBe(
      getComputedStyle(link).backgroundColor,
    );
    await userEvent.keyboard("{Tab}");
    await expect.element(search).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect.element(sort).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    const resume = page.getByRole("link", { name: "Resume at " + title });
    await expect.element(resume, { timeout: 300 }).toHaveFocus();
    expectFocusedLink(resume.element(), "#shelf-bookmark");
    await expectNativeClick(resume.element(), "modified click");
    cancelNextClick();
    await userEvent.keyboard("{Enter}");
    expect(document.activeElement).toBe(resume.element());
    const rect = resume.element().getBoundingClientRect();
    expect(document.elementFromPoint(rect.left + 20, rect.top + 15)).toBe(resume.element());
    expect(scrollY).toBe(start);
    await userEvent.keyboard("{Enter}");
    expect(document.activeElement).toBe(link);
    expect(scrollY).toBe(start);
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    const previous = tile.previousElementSibling;
    if (!previous) throw Error("Missing previous book");
    expect(previous.contains(document.activeElement)).toBe(true);
    inView(previous);
    await search.fill("edition");
    expect(grid.querySelector("[aria-current]")).toBeNull();
    expect(resume.all()).toHaveLength(0);
  },
);

it("keeps a partly visible row in short landscape and restores its exact offset", async () => {
  const grid = await browse(568);
  await page.viewport(568, 320);
  const tile = row(grid, 90);
  window.scrollBy(0, 175);
  const start = scrollY;
  await spines.click();
  inView(tile);
  await posters.click();
  expect(Math.abs(scrollY - start)).toBeLessThanOrEqual(1);
});

it("signals the available view on hover without changing the selected layout", async () => {
  await browse(1440);
  await posters.hover();
  const before = getComputedStyle(spines.element()).color;
  await spines.hover();
  expect(getComputedStyle(spines.element()).color).not.toBe(before);
  await expect.element(posters).toHaveAttribute("aria-pressed", "true");
});

async function enlargedShelf(layout: string, landscape: boolean) {
  await page.viewport(landscape ? 800 : 360, landscape ? 360 : 800);
  const root = document.documentElement;
  const previous = root.style.fontSize;
  root.style.fontSize = "200%";
  const books = shows.slice(0, 26).map(({ show, facts }) => ({
    show: { ...show, name: "Winter Radio" },
    facts,
    spine: {
      watch: { id: 102, season: 1, episode: 2 },
      unwatch: { id: 101, season: 1, episode: 1 },
    },
  }));
  const actions = {
    save: () => Promise.reject(new Error("Unexpected Watch")),
    restore: () => Promise.reject(new Error("Unexpected Undo")),
  };
  const unmount = mount(
    <Shell path="/library" date="2026-12-14">
      {landscape ? <Library shows={books} actions={actions} /> : <Library shows={books} />}
    </Shell>,
  );

  cleanup = () => {
    unmount();
    root.style.fontSize = previous;
  };
  if (layout === "Spines") await spines.click();
  await document.fonts.ready;
  const toolbar = document.querySelector(".library-toolbar");
  const mast = document.querySelector(".mast");
  const links = document.querySelectorAll<HTMLAnchorElement>(".library-grid a");
  const next = links[12],
    first = links[11];
  if (!toolbar || !mast || !next || !first) throw Error("Missing shelf");
  return { toolbar, mast, first, next };
}

it.each(["Spines", "Posters"])(
  "keeps both edges of a focused %s link clear of wrapped controls at double text",
  async (layout) => {
    const { toolbar, mast, first, next } = await enlargedShelf(layout, false);
    first.focus();
    window.scrollBy(0, first.getBoundingClientRect().bottom - mast.getBoundingClientRect().top + 9);
    const check = (link: HTMLAnchorElement) => {
      expect(document.activeElement).toBe(link);
      const box = link.getBoundingClientRect();
      const top = toolbar.getBoundingClientRect().bottom;
      const bottom = mast.getBoundingClientRect().top;
      expect(box.height + 12).toBeLessThan(bottom - top);
      expect.soft(box.top - top).toBeGreaterThanOrEqual(6);
      expect.soft(bottom - box.bottom).toBeGreaterThanOrEqual(6);
    };
    await userEvent.tab();
    check(next);
    window.scrollBy(
      0,
      next.getBoundingClientRect().top - toolbar.getBoundingClientRect().bottom - 9,
    );
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    check(first);
  },
);

it.each(["Spines", "Posters"])(
  "reveals the %s title or episode action while tabbing back past the landscape toolbar",
  async (layout) => {
    const { toolbar, mast, first, next } = await enlargedShelf(layout, true);
    next.focus();
    window.scrollBy(
      0,
      next.getBoundingClientRect().top - toolbar.getBoundingClientRect().bottom - 9,
    );
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    const active = document.activeElement;
    expect(active?.closest("li")).toBe(first.closest("li"));
    const target = active?.matches("a") ? active.querySelector("h3") : active;
    if (!target) throw Error("Missing active title or action");
    const box = target.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(toolbar.getBoundingClientRect().bottom);
    expect(box.bottom).toBeLessThanOrEqual(mast.getBoundingClientRect().top);
  },
);

it("opens a landscape shelf with the first title and its Watch command above the tabs at double text", async () => {
  const { toolbar, mast } = await enlargedShelf("Spines", true);
  const title = document.querySelector(".library-grid h3");
  const watch = document.querySelector(".library-grid button[data-watch]");
  if (!title || !watch) throw Error("No episode available");
  for (const element of [title, watch]) {
    const box = element.getBoundingClientRect();
    expect.soft(box.top).toBeGreaterThanOrEqual(toolbar.getBoundingClientRect().bottom);
    expect.soft(box.bottom).toBeLessThanOrEqual(mast.getBoundingClientRect().top);
    expect
      .soft(
        element.contains(
          document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
        ),
      )
      .toBe(true);
  }
});

it("keeps a distant Unwatch reached directly from the document clear of the landscape filters", async () => {
  const { toolbar, mast, next } = await enlargedShelf("Spines", true);
  const command = next.closest("li")?.querySelector<HTMLButtonElement>("[data-unwatch]");
  if (!command) throw Error("Missing Unwatch");
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  command.focus();
  expect(document.activeElement).toBe(command);
  const box = command.getBoundingClientRect();
  expect(box.top).toBeGreaterThanOrEqual(toolbar.getBoundingClientRect().bottom);
  expect(box.bottom).toBeLessThanOrEqual(mast.getBoundingClientRect().top);
});
