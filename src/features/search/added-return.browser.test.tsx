import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import { EntryMemory } from "../../ui/entry-memory";
import { Shell } from "../../ui/shell";
import "../../ui/tokens.css";
import type { SearchHit } from "../show/types";
import { SearchPage } from "./SearchPage";

const titles = Array.from({ length: 25 }, (_, i) => ({
  name: i === 13 ? "Winter station" : "Series " + String(i),
  originalName: "Unknown",
  tmdbId: i + 1,
  firstAirDate: null,
  posterPath: null,
  inLibrary: false,
}));
const saved = {
  name: "Winter station",
  tmdbId: 14,
  originalName: "Unknown",
  firstAirDate: null,
  posterPath: null,
  inLibrary: true,
};
const field = page.getByRole("searchbox");
const guide = page.getByRole("link", { name: /Winter station.*In library/ });

async function returnFromShow(promoted = false, withLocal = false, earlier?: "early" | "late") {
  await page.viewport(390, 844);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    root.unmount();
    host.remove();
  });
  const local = withLocal
    ? titles.slice(0, 12).map((hit) => ({ ...hit, originalName: "Alias" }))
    : [];
  const reply = deferred<SearchHit[]>();
  const search = vi.fn(() => reply.promise).mockResolvedValueOnce(titles);
  const first = deferred<"stayed">();
  const add = vi.fn(async (id: number) => {
    if (id === 4) return first.promise;
    visit("show");
    return "opened" as const;
  });
  function visit(entry: string, added = false) {
    const shows = added
      ? [...local, { ...saved, originalName: promoted ? "Alias" : "Unknown" }]
      : local;
    flushSync(() => {
      root.render(
        <EntryMemory entry={entry}>
          {entry === "show" || entry === "calendar" ? (
            <h2 style={{ minHeight: "220vh" }}>Guide</h2>
          ) : (
            <Shell path="/search" date="2026-12-16">
              <SearchPage
                shows={shows}
                search={search}
                preview={() => Promise.resolve([])}
                add={add}
              />
            </Shell>
          )}
        </EntryMemory>,
      );
    });
  }
  visit("results");
  await field.fill("Alias");
  if (earlier) {
    search.mockResolvedValueOnce(titles);
    await page.getByRole("button", { name: "Add Series 3", exact: true }).click();
    await page.getByRole("button", { name: "Add to library" }).click();
    await expect.element(page.getByRole("button", { name: "Adding…" })).toBeDisabled();
    visit("calendar");
    if (earlier === "early") {
      first.resolve("stayed");
      await new Promise(requestAnimationFrame);
    }
    visit("results");
  }
  const link = page.getByRole("link", { name: "Winter station", exact: true });
  await expect.element(link).toBeVisible();
  link.element().scrollIntoView({ block: "center" });
  window.scrollBy(0, -48);
  const top = link.element().getBoundingClientRect().top;
  expect(window.scrollY).toBeGreaterThan(500);
  await page.getByRole("button", { name: "Add Winter station" }).click();
  await page.getByRole("button", { name: "Add to library" }).click();
  await expect.element(page.getByRole("heading", { name: "Guide" })).toBeVisible();
  if (earlier === "late") {
    first.resolve("stayed");
    await new Promise(requestAnimationFrame);
  }
  if (withLocal) window.scrollTo(0, 967);
  visit("results", true);
  if (withLocal) {
    // The router resets the guide offset after rendering the local matches.
    expect(window.scrollY).toBeGreaterThan(0);
    window.scrollTo(0, 0);
  }
  await expect.element(field).toHaveValue("Alias");
  await expect.poll(() => search.mock.calls.length).toBe(earlier ? 3 : 2);
  return { top, add, visit, reply };
}

it.each([false, true])(
  "restores the saved series link after Add, promoted %s",
  async (promoted) => {
    const { top, add, visit, reply } = await returnFromShow(promoted);
    if (promoted) await expect.element(guide, { timeout: 900 }).toHaveFocus();
    reply.resolve([...titles.slice(0, 13), saved, ...titles.slice(14)]);
    await expect.element(guide, { timeout: 900 }).toHaveFocus();
    await new Promise(requestAnimationFrame);
    const box = guide.element().getBoundingClientRect();
    if (!promoted) expect(Math.abs(box.top - top)).toBeLessThanOrEqual(1);
    for (const y of [box.top + 2, box.bottom - 2])
      expect(guide.element().contains(document.elementFromPoint(box.x + box.width / 2, y))).toBe(
        true,
      );
    expect(add).toHaveBeenCalledExactlyOnceWith(14, { kind: "nothing" });
    visit("show");
    visit("fresh", true);
    await expect.element(field).toHaveFocus();
    await expect.element(field).toHaveValue("");
  },
);

it.each(["tab", "edit", "wheel", "missing"])(
  "honours %s during a delayed return",
  async (action) => {
    const { reply } = await returnFromShow();
    if (action === "tab") {
      const search = page.getByRole("link", { name: "Search", exact: true });
      search.element().focus();
      await userEvent.tab();
      await expect.element(field).toHaveFocus();
    }
    if (action === "wheel") document.dispatchEvent(new WheelEvent("wheel"));
    if (action === "edit") await field.fill("new query");
    reply.resolve(action === "missing" ? [] : [...titles.slice(0, 13), saved]);
    if (action === "missing") await expect.element(page.getByText("No shows found.")).toBeVisible();
    else await expect.element(guide).toBeVisible();
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).not.toBe(guide.query());
    if (action !== "wheel") await expect.element(field).toHaveFocus();
    if (action === "edit") await expect.element(field).toHaveValue("new query");
    expect(window.scrollY).toBe(0);
  },
);

it("restores a delayed alias after the router resets the guide scroll", async () => {
  const { top, reply } = await returnFromShow(false, true);
  reply.resolve([...titles.slice(0, 13), saved, ...titles.slice(14)]);
  await expect.element(guide, { timeout: 900 }).toHaveFocus();
  expect(Math.abs(guide.element().getBoundingClientRect().top - top)).toBeLessThanOrEqual(1);
});

it("leaves a reader scrolling local matches in place when the saved alias arrives", async () => {
  const { reply } = await returnFromShow(false, true);
  window.scrollTo(0, 270);
  await new Promise(requestAnimationFrame);
  expect(window.scrollY).toBe(270);
  reply.resolve([...titles.slice(0, 13), saved]);
  await expect.element(guide).toBeVisible();
  await new Promise(requestAnimationFrame);
  expect(window.scrollY).toBe(270);
  expect(document.activeElement).not.toBe(guide.element());
});

it.each(["early", "late"] as const)(
  "returns to the series that opened its guide when a previous Add finishes %s",
  async (when) => {
    const { top, add, reply } = await returnFromShow(false, false, when);
    reply.resolve(
      titles.map((hit) => ({ ...hit, inLibrary: hit.tmdbId === 4 || hit.tmdbId === 14 })),
    );
    await expect.element(guide, { timeout: 900 }).toHaveFocus();
    expect(Math.abs(guide.element().getBoundingClientRect().top - top)).toBeLessThanOrEqual(1);
    expect(add.mock.calls.map(([id]) => id)).toEqual([4, 14]);
  },
);
