import { flushSync } from "react-dom";
import { expectCompactTargets } from "../../tests/compact-target";
import { afterEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
});
const shows = [
  series("North", { tmdbId: 4, lastActivityAt: "2025-01-01" }),
  series("Aria", { tmdbId: 8, status: "completed", episodes: [episode(1, { watched: true })] }),
  series("Blue", { tmdbId: 6, status: "plan", episodes: [] }),
].map((show) => ({ show, facts: showFacts(show, "2026-12-13") }));
function links() {
  return Array.from(document.querySelectorAll(".library-grid a"), (el) => el.getAttribute("href"));
}
it.each([390, 1440])("filters and sorts the whole collection at %i px", async (width) => {
  await page.viewport(width, 844);
  cleanup = mount(<Library shows={shows} />);
  expect(links()).toEqual(["/show/4"]);
  await page.getByLabelText("Show status").selectOptions("all");
  expect(links()).toEqual(["/show/4", "/show/8", "/show/6"]);
  await expect
    .element(page.getByRole("progressbar", { name: "North progress" }))
    .toHaveAttribute("aria-valuetext", "1 of 2 aired episodes watched");
  const sort = page.getByLabelText("Sort by");
  await sort.selectOptions("name");
  expect(links()).toEqual(["/show/8", "/show/6", "/show/4"]);
  await sort.selectOptions("progress");
  expect(links()).toEqual(["/show/8", "/show/4", "/show/6"]);
  await sort.selectOptions("next-air");
  expect(links()[0]).toBe("/show/4");
  const status = page.getByRole("combobox", { name: "Show status" });
  await expect.element(status, { timeout: 850 }).toBeVisible();
  expect(status.element().querySelectorAll("option")).toHaveLength(7);
  await status.selectOptions("completed");
  expect(links()).toEqual(["/show/8"]);
  await page.getByLabelText("Filter by title").fill("North");
  await expect.element(page.getByText("No matching shows")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect.element(page.getByLabelText("Filter by title"), { timeout: 750 }).toHaveFocus();
  expect(links()).toHaveLength(3);
  await page.getByLabelText("Filter by title").fill(" nOr ");
  expect(links()).toEqual(["/show/4"]);
});
it("keeps the empty Library action above the dock during keyboard navigation", async () => {
  await page.viewport(360, 800);
  const previous = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  try {
    cleanup = mount(
      <Shell path="/library" date="2026-12-14">
        <Library shows={[]} />
      </Shell>,
    );
    await document.fonts.ready;
    page.getByRole("link", { name: "Search", exact: true }).element().focus();
    await userEvent.tab();
    const find = page.getByRole("link", { name: "Find a show" });
    await expect.element(find).toHaveFocus();
    const dock = page.getByRole("complementary").element().getBoundingClientRect();
    const style = getComputedStyle(find.element());
    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    expect(find.element().getBoundingClientRect().bottom + ring).toBeLessThanOrEqual(dock.top);
  } finally {
    document.documentElement.style.fontSize = previous;
    window.scrollTo(0, 0);
  }
});

it("points an empty library to Search", async () => {
  cleanup = mount(<Library shows={[]} />);
  await expect
    .element(page.getByRole("link", { name: "Find a show" }))
    .toHaveAttribute("href", "/search");
});

it("browses spines without changing filters, rank, progress or destination", async () => {
  cleanup = mount(<Library shows={shows} />);
  await page.getByLabelText("Show status").selectOptions("all");
  await page.getByLabelText("Sort by").selectOptions("name");
  await page.getByLabelText("Filter by title").fill("r");
  const expected = links();
  const shelf = page.getByRole("button", { name: "Spines" });
  await shelf.click({ timeout: 1500 });
  await expect.element(shelf).toHaveAttribute("aria-pressed", "true");
  expect(links()).toEqual(expected);
  await expect
    .element(page.getByRole("progressbar", { name: "North progress" }))
    .toHaveAttribute("aria-valuenow", "50");
  await page.getByRole("button", { name: "Posters" }).click();
  expect(links()).toEqual(expected);
});

it.each([320, 390])("keeps controls compact at %i px across all status labels", async (width) => {
  await page.viewport(width, 844);
  cleanup = mount(
    <Library
      shows={Array.from({ length: 465 }, (_, i) => {
        const show = series("Volume " + String(i), {
          tmdbId: i + 1,
          status: i < 150 ? "plan" : "completed",
        });
        return { show, facts: showFacts(show, "2026-12-13") };
      })}
    />,
  );
  const select = page.getByRole("combobox", { name: "Show status" });
  const search = page.getByLabelText("Filter by title").element();
  expectCompactTargets("Posters", "Spines");
  for (const value of ["all", "plan", "completed", "dropped", "caught-up", "watching", "paused"]) {
    await select.selectOptions(value);
    expect(document.body.scrollWidth).toBeLessThanOrEqual(width);
    expect(
      search.getBoundingClientRect().top - select.element().getBoundingClientRect().top,
    ).toBeLessThan(64);
    expect(select.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
});

it("turns visible jackets, moves the layout tab, and keeps filters and sorting connected to the results", async () => {
  await page.viewport(390, 844);
  cleanup = mount(<Library shows={shows} />);
  const artwork = () =>
    document.querySelector(".library-grid .show-print-poster")?.getAnimations() ?? [];
  const group = page.getByRole("group", { name: "Library layout" }).element();
  expect(artwork()).toHaveLength(0);
  await page.getByRole("button", { name: "Spines" }).click();
  expect(
    artwork().some(
      (a) =>
        a.effect instanceof KeyframeEffect &&
        a.effect.getKeyframes().some((k) => String(k.transform).includes("rotateY")),
    ),
  ).toBe(true);
  expect(group.getAnimations({ subtree: true }).length).toBeGreaterThan(0);
  await page.getByLabelText("Show status").selectOptions("all");
  await page.getByLabelText("Sort by").selectOptions("name");
  expect(links()[0]).toBe("/show/8");
  expect(artwork().length).toBeGreaterThan(0);
  await page.getByLabelText("Filter by title").fill("No such series");
  const empty = page.getByText("No matching shows").element().parentElement;
  expect(empty?.getAnimations().length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Clear filters" }).click();
  expect(artwork().length).toBeGreaterThan(0);
});

it.each(["End", "search"])("reaches the full collection during opening via %s", async (action) => {
  await page.viewport(360, 800);
  const collection = Array.from({ length: 121 }, (_, i) => {
    const show = series("Winter " + String(i).padStart(3, "0"), {
      tmdbId: i + 1,
      status: i === 120 ? "completed" : "watching",
    });
    return { show, facts: showFacts(show, "2026-01-01") };
  });
  cleanup = mount(<Library shows={collection} opening />);
  const shelf = page.getByRole("list");
  await expect.element(shelf).toHaveAttribute("aria-busy", "true");
  await expect.element(page.getByRole("status")).toHaveTextContent("120 / 121");
  await expect.element(page.getByRole("heading", { name: "Winter 000" })).toBeVisible();
  const last = page.getByRole("heading", { name: "Winter 119" });
  expect(last.query()).toBeNull();
  if (action === "End") {
    await userEvent.keyboard("{End}");
    expect(last.query()).toBeInTheDocument();
    await expect.poll(() => last.element().getBoundingClientRect().top).toBeLessThan(innerHeight);
  } else {
    await page.getByLabelText("Filter by title").fill("119");
    await expect.element(last).toBeVisible();
    expect(links()).toEqual(["/show/120"]);
  }
  expect(shelf.element().getAttribute("aria-busy")).not.toBe("true");
});

it.each(["End", "reverse", "finish", "query", "filter", "sort", "scrolled", "read-only"])(
  "prioritizes the visible episode controls only on a fresh unfiltered shelf · %s",
  async (step) => {
    await page.viewport(360, 800);
    const collection = Array.from({ length: 120 }, (_, i) => {
      const show = series("Signal " + String(i).padStart(3, "0"), { tmdbId: i + 1 });
      return {
        show,
        facts: showFacts(show, "2026-01-01"),
        spine: { watch: { id: i + 1, season: 1, episode: 2 }, unwatch: null },
      };
    });
    const actions = {
      save: () => Promise.resolve({ undoToken: null, milestone: null }),
      restore: () => Promise.resolve({ restored: 0, skipped: 0 }),
    };
    cleanup = mount(
      step === "read-only" ? (
        <Library shows={collection} />
      ) : (
        <Library shows={collection} actions={actions} />
      ),
    );
    const list = page.getByRole("list");
    const spines = page.getByRole("button", { name: "Spines" });
    const posters = page.getByRole("button", { name: "Posters" });
    const first = page.getByRole("link", { name: /Signal 000/ }).element();
    const flip = (control: Element) => {
      if (!(control instanceof HTMLButtonElement)) throw Error("Missing switch");
      control.focus();
      flushSync(() => {
        control.click();
      });
    };
    if (step === "query") await page.getByLabelText("Filter by title").fill("Signal");
    if (step === "filter") {
      const status = page.getByLabelText("Show status");
      await status.selectOptions("all");
      await status.selectOptions("watching");
    }
    if (step === "sort") await page.getByLabelText("Sort by").selectOptions("status");
    if (step === "scrolled") window.scrollTo(0, 8);
    flip(spines.element());
    if (!["End", "reverse", "finish"].includes(step)) {
      expect(links()).toHaveLength(120);
      expect(links().at(-1)).toBe("/show/120");
      expect(list.element()).not.toHaveAttribute("aria-busy", "true");
      return;
    }
    expect(page.getByRole("status").element()).toHaveTextContent("120");
    expect(list.element()).toHaveAttribute("aria-busy", "true");
    const watch = page.getByRole("button", { name: "Watch S01E02 · Signal 000" });
    expect(watch.element()).toBeVisible();
    expect(watch.element()).toBeEnabled();
    expect(page.getByRole("link", { name: /Signal 000/ }).element()).toBe(first);
    if (step === "End") {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
      expect(links()).toHaveLength(120);
    } else if (step === "reverse") {
      flip(posters.element());
      expect(watch.query()).toBeNull();
      expect(posters.element()).toHaveFocus();
    } else watch.element().focus();
    await expect.element(list).not.toHaveAttribute("aria-busy", "true");
    expect(links()).toHaveLength(120);
    expect(links().at(-1)).toBe("/show/120");
    if (step === "finish") expect(watch.element()).toHaveFocus();
  },
);
