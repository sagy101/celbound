import { useState } from "react";
import { expect, it, onTestFinished } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount, series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

const sort = page.getByLabelText("Sort by");
const spines = page.getByRole("button", { name: "Spines" });
const posters = page.getByRole("button", { name: "Posters" });
const filter = page.getByLabelText("Filter by title");

async function openShelves(width: number) {
  await page.viewport(width, 844);
  const shows = Array.from({ length: 90 }, (_, i) => {
    const show = series("Edition " + String(90 - i).padStart(2, "0"), {
      tmdbId: i + 1,
      status: i % 3 ? "watching" : "completed",
    });
    return { show, facts: showFacts(show, "2026-12-14") };
  });
  const cleanup = mount(
    <Shell path="/library" date="2026-12-14">
      <Library shows={shows} />
    </Shell>,
  );
  onTestFinished(() => {
    cleanup();
    window.scrollTo(0, 0);
  });
  await document.fonts.ready;
  expect(
    Array.from(sort.element().querySelectorAll("option"), (item) => item.textContent),
  ).toContain("Status");
  await page.getByLabelText("Show status").selectOptions("all");
  await sort.selectOptions("status");
}

it("groups visible titles alphabetically within each status and returns to a flat shelf", async () => {
  await openShelves(390);
  const watching = page.getByRole("heading", { name: "Watching 60" });
  const finished = page.getByRole("heading", { name: "Completed 30" });
  await expect.element(watching, { timeout: 900 }).toBeVisible();
  await expect.element(finished).toBeInTheDocument();
  const firstRow = page.getByRole("list").getByRole("listitem").first();
  await expect
    .element(firstRow.getByRole("heading", { name: "Watching 60" }), { timeout: 500 })
    .toBeVisible();
  const books = () =>
    Array.from(document.querySelectorAll(".library-grid a"), (a) => a.getAttribute("href"));
  const sorted = books();
  expect(sorted).toHaveLength(90);
  expect(sorted.slice(0, 3)).toEqual(["/show/90", "/show/89", "/show/87"]);
  expect(sorted[60]).toBe("/show/88");
  await spines.click();
  expect(books()).toEqual(sorted);
  await filter.fill("Edition 0");
  await expect
    .element(page.getByRole("heading", { name: "Watching 6", exact: true }))
    .toBeVisible();
  await expect
    .element(page.getByRole("heading", { name: "Completed 3", exact: true }))
    .toBeInTheDocument();
  await page.getByRole("combobox", { name: "Show status" }).selectOptions("completed");
  expect(books()).toHaveLength(3);
  await expect
    .element(page.getByRole("heading", { name: "Completed 3", exact: true }))
    .not.toBeInTheDocument();
  await page.getByRole("combobox", { name: "Show status" }).selectOptions("all");
  await sort.selectOptions("name");
  expect(books().slice(0, 3)).toEqual(["/show/90", "/show/89", "/show/88"]);
  await expect
    .element(page.getByRole("heading", { name: "Watching 6", exact: true }))
    .not.toBeInTheDocument();
});

it.each([320, 390, 1440])(
  "tracks the first book rather than a divider across a deep keyboard switch at %i",
  async (width) => {
    await openShelves(width);
    const group = page.getByRole("heading", { name: "Completed 30" }).element();
    window.scrollBy(0, group.getBoundingClientRect().top - 142);
    const first = page.getByRole("list").getByRole("link", { name: /Edition 03/ });
    const top = first.element().getBoundingClientRect().top;
    expect(top).toBeGreaterThan(142);
    spines.element().focus({ preventScroll: true });
    await userEvent.keyboard("{Enter}");
    await expect.element(first, { timeout: 900 }).toHaveAttribute("aria-current", "location");
    expect(first.element().getBoundingClientRect().top).toBeGreaterThan(
      sort.element().getBoundingClientRect().bottom,
    );
    await posters.click();
    expect(Math.abs(first.element().getBoundingClientRect().top - top)).toBeLessThanOrEqual(1);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it.each([390, 1440])(
  "keeps the keyboard on a book when finishing the last volume above a divider at %i",
  async (width) => {
    await page.viewport(width, 844);
    function Collection() {
      const [finished, setFinished] = useState(false);
      const shows = ["Alpha", "Beta", "Cedar", "Delta", "Echo"].map((name, i) => {
        const watching = i < 2 || (i === 2 && !finished);
        const show = series(name, { tmdbId: i + 1, status: watching ? "watching" : "completed" });
        return {
          show,
          facts: showFacts(show, "2026-12-14"),
          spine: {
            watch: watching
              ? { id: i + 11, season: 1, episode: 2, version: { addedAt: "2025", changedAt: null } }
              : null,
            unwatch: { id: i + 31, season: 1, episode: 1 },
          },
        };
      });
      return (
        <Library
          shows={shows}
          actions={{
            save: () => {
              setFinished(true);
              return Promise.resolve({ undoToken: "proof", milestone: null });
            },
            restore: () => {
              setFinished(false);
              return Promise.resolve({ restored: 1, skipped: 0 });
            },
          }}
        />
      );
    }
    const cleanup = mount(<Collection />);
    onTestFinished(cleanup);
    await page.getByLabelText("Show status").selectOptions("all");
    await sort.selectOptions("status");
    await spines.click();
    const watch = page.getByRole("button", { name: "Watch S01E02 · Cedar" });
    watch.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("heading", { name: "Completed 3" })).toBeVisible();
    await expect.element(page.getByRole("link", { name: /Cedar/ }), { timeout: 500 }).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect
      .element(page.getByRole("button", { name: "Unwatch S01E01 · Cedar" }), { timeout: 500 })
      .toHaveFocus();
    const undo = page.getByRole("button", { name: "Undo" });
    undo.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(watch, { timeout: 500 }).toBeVisible();
    await expect.element(page.getByRole("link", { name: /Cedar/ }), { timeout: 500 }).toHaveFocus();
  },
);

it.each([320, 390])("keeps spine commands in view at double text size at %i", async (width) => {
  await page.viewport(width, width === 320 ? 680 : 844);
  const root = document.documentElement;
  const previous = root.style.fontSize;
  root.style.fontSize = "200%";
  onTestFinished(() => {
    root.style.fontSize = previous;
  });
  const shows = Array.from({ length: 9 }, (_, i) => {
    const show = series("Volume " + String(i + 1), {
      tmdbId: i + 1,
      status: i < 5 ? "watching" : "paused",
    });
    return {
      show,
      facts: showFacts(show, "2026-12-14"),
      spine: {
        watch: { id: i + 11, season: 1, episode: 2 },
        unwatch: { id: i + 31, season: 1, episode: 1 },
      },
    };
  });
  onTestFinished(
    mount(
      <Shell path="/library" date="2026-12-14">
        <Library
          shows={shows}
          actions={{
            save: () => Promise.reject(new Error("Unexpected write")),
            restore: () => Promise.reject(new Error("Unexpected undo")),
          }}
        />
      </Shell>,
    ),
  );
  await document.fonts.ready;
  await page.getByLabelText("Show status").selectOptions("all");
  await sort.selectOptions("status");
  await spines.click();
  sort.element().focus();
  const bar = page.getByRole("navigation", { name: "Primary" }).element();
  let checked = 0;
  for (let i = 0; i < 11; i++) {
    await userEvent.keyboard("{Tab}");
    const item = document.activeElement;
    if (!(item instanceof HTMLButtonElement)) continue;
    const rect = item.getBoundingClientRect();
    expect(rect.bottom).toBeLessThanOrEqual(bar.getBoundingClientRect().top);
    expect(rect.top).toBeGreaterThanOrEqual(0);
    checked++;
  }
  expect(checked).toBeGreaterThanOrEqual(6);
});

it.each([
  { width: 360, filtered: false },
  { width: 1440, filtered: false },
  { width: 360, filtered: true },
])(
  "follows the last book when the shelf contracts at $width with filtering $filtered",
  async ({ width, filtered }) => {
    await page.viewport(width, 800);
    function Collection() {
      const [finished, setFinished] = useState(true);
      const shows = ["Alpha", "Zulu"].map((name, i) => {
        const watched = i === 1 ? finished : filtered;
        const show = series(name, { tmdbId: i + 1, status: watched ? "completed" : "plan" });
        const episode = {
          id: i + 11,
          season: 1,
          episode: 1,
          version: { addedAt: "2025", changedAt: null },
        };
        return {
          show,
          facts: showFacts(show, "2026-12-14"),
          spine: { watch: watched ? null : episode, unwatch: watched ? episode : null },
        };
      });
      return (
        <Library
          shows={shows}
          actions={{
            save: () => {
              setFinished(false);
              return Promise.resolve({ undoToken: "proof", milestone: null });
            },
            restore: () => {
              setFinished(true);
              return Promise.resolve({ restored: 1, skipped: 0 });
            },
          }}
        />
      );
    }
    const cleanup = mount(
      <Shell path="/library" date="2026-12-14">
        <Collection />
      </Shell>,
    );
    onTestFinished(cleanup);
    await sort.selectOptions("status");
    if (filtered) await page.getByLabelText("Show status").selectOptions("completed");
    await spines.click();
    const zulu = page.getByRole("link", { name: /Zulu/ });
    const unwatch = page.getByRole("button", { name: "Unwatch S01E01 · Zulu" });
    unwatch.element().focus();
    const start = unwatch.element().getBoundingClientRect();
    await userEvent.keyboard("{Enter}");
    const remaining = filtered ? page.getByRole("link", { name: /Alpha/ }) : zulu;
    const watch = page.getByRole("button", {
      name: filtered ? "Unwatch S01E01 · Alpha" : "Watch S01E01 · Zulu",
      exact: true,
    });
    await expect.element(unwatch).not.toBeInTheDocument();
    const end = remaining.element().closest("ul")?.getBoundingClientRect().bottom;
    expect(end).toBeLessThan(start.top + start.height / 2);
    await expect.element(remaining, { timeout: 500 }).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect.element(watch).toHaveFocus();
    page.getByRole("button", { name: "Undo", exact: true }).element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(unwatch).toBeVisible();
    await expect.element(zulu, { timeout: 500 }).toHaveFocus();
  },
);
