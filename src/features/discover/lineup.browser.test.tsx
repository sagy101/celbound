import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { Shell } from "../../ui/shell";
import { page, userEvent } from "vitest/browser";
import { DiscoverPage } from "./DiscoverPage";
import type { DiscoverCard } from "./types";
import "../../ui/tokens.css";

function item(id: number): DiscoverCard {
  return {
    id,
    tmdbId: id,
    title: "Train " + String(id),
    genres: ["Adventure"],
    services: [id % 2 ? "North" : "South"],
    poster: null,
    banner: null,
    trailer: null,
    score: 84,
    why: "",
    wildcard: false,
    premiere: null,
    inLibrary: false,
  };
}
let cleanup: () => void;
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
async function lineup(count = 2, shell = false) {
  await page.viewport(390, 844);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let resolve!: () => void, reject!: (error: Error) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  const save = { promise, resolve, reject };
  const dismiss = vi
    .fn<(id: number) => Promise<void>>()
    .mockReturnValueOnce(save.promise)
    .mockResolvedValue(undefined);
  const data = {
    season: "Fall",
    nextSeason: "Winter",
    sequels: [],
    picks: [],
    upcoming: Array.from({ length: count }, (_, i) => item(i + 1)),
  };
  const add = vi.fn().mockResolvedValue({ inserted: true });
  const list = <DiscoverPage data={data} add={add} dismiss={dismiss} />;
  flushSync(() => {
    root.render(
      shell ? (
        <Shell date="2026-12-14" path="/discover">
          {list}
        </Shell>
      ) : (
        list
      ),
    );
  });
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  await document.fonts.ready;
  const button = page.getByRole("button", { name: "Not interested in Train 1" }).element();
  const filter = page.getByLabelText("Streaming service").element();
  if (!(button instanceof HTMLButtonElement && filter instanceof HTMLSelectElement))
    throw Error("Missing controls");
  return { button, filter, save, dismiss, add };
}
const changing = (el: Element) =>
  el.getAnimations({ subtree: true }).filter((a) => a.playState === "running");
const pick = (id: number) => {
  const card = page
    .getByRole("heading", { name: "Train " + String(id), exact: true })
    .element()
    .closest("article");
  if (!card) throw Error("Missing pick");
  return card;
};
it("keeps the pending action in place, then offers a focused retry without moving other picks on failure", async () => {
  const { button, save, dismiss } = await lineup();
  button.focus();
  const next = pick(2);
  const hit = next.querySelector(".story-hit");
  const plate = next.querySelector(".discover-plate");
  if (!hit || !plate) throw Error("Missing artwork");
  // Park the pointer on the next cover. Finish only its initial hover tilt before measuring.
  await userEvent.hover(hit);
  for (const effect of plate.getAnimations())
    if (effect instanceof CSSTransition && effect.transitionProperty === "transform")
      effect.finish();
  const position = next.getBoundingClientRect();
  expect(changing(next)).toHaveLength(0);
  const before = button.getBoundingClientRect();
  button.click();
  await expect.element(page.getByRole("button", { name: "Hiding Train 1…" })).toBeDisabled();
  expect(button.getBoundingClientRect().toJSON()).toEqual(before.toJSON());
  expect(next.getBoundingClientRect().toJSON()).toEqual(position.toJSON());
  expect(changing(next)).toHaveLength(0);
  button.click();
  expect(dismiss).toHaveBeenCalledTimes(1);
  save.reject(new TypeError("Failed to fetch"));
  await expect
    .element(page.getByRole("alert"), { timeout: 1000 })
    .toHaveTextContent("Could not hide Train 1. Check your connection and try again.");
  await expect
    .element(page.getByRole("button", { name: "Reload Discover" }))
    .not.toBeInTheDocument();
  const retry = page.getByRole("button", { name: "Retry hiding Train 1" });
  await expect.element(retry).toHaveFocus();
  expect(pick(2)).toBe(next);
  expect(next.getBoundingClientRect().toJSON()).toEqual(position.toJSON());
  expect(changing(next)).toHaveLength(0);
  await retry.click();
  await expect
    .element(page.getByRole("status").filter({ hasText: "Train 1 hidden" }))
    .toHaveTextContent("Train 1 hidden");
  expect(dismiss).toHaveBeenCalledTimes(2);
  await expect.element(page.getByRole("button", { name: "Add Train 2" })).toHaveFocus();
});
it("immediately commits a successful hide and moves its successor while keeping it usable", async () => {
  const { button, save } = await lineup();
  button.focus();
  const top = pick(2).getBoundingClientRect().top;
  button.click();
  save.resolve();
  await save.promise;
  expect(button.isConnected).toBe(false);
  const next = pick(2);
  expect(next.getBoundingClientRect().top).toBeLessThan(top);
  expect.soft(next.getAnimations().length).toBeGreaterThan(0);
  expect(changing(next).length).toBeGreaterThan(0);
  expect(document.activeElement).toBe(page.getByRole("button", { name: "Add Train 2" }).element());
  await Promise.all(changing(next).map((a) => a.finished));
  expect(changing(next)).toHaveLength(0);
});
it.each([false, true])(
  "explains the last dismissal and focuses the section, reduced motion %s",
  async (reduced) => {
    const { button, save } = await lineup(1);
    if (reduced) vi.spyOn(window, "matchMedia").mockReturnValue(window.matchMedia("all"));
    button.focus();
    button.click();
    save.resolve();
    await save.promise;
    const empty = page.getByText("No more upcoming titles.").element();
    expect(changing(empty).length > 0).toBe(!reduced);
    await expect.element(page.getByRole("heading", { name: "Upcoming" })).toHaveFocus();
    await expect
      .element(page.getByRole("status").filter({ hasText: "Train 1 hidden" }))
      .toHaveTextContent("Train 1 hidden");
  },
);
it("reprints a filtered shelf once and ignores a late hide of a title no longer on it", async () => {
  const { button, save, filter } = await lineup(3);
  button.focus();
  button.click();
  filter.focus();
  filter.value = "South";
  filter.dispatchEvent(new Event("change", { bubbles: true }));
  const row = pick(2);
  const first = changing(row);
  expect(first.length).toBeGreaterThan(0);
  filter.value = "";
  filter.dispatchEvent(new Event("change", { bubbles: true }));
  expect(first.every((a) => a.playState === "idle")).toBe(true);
  filter.value = "South";
  filter.dispatchEvent(new Event("change", { bubbles: true }));
  const current = changing(row);
  save.resolve();
  await save.promise;
  expect(changing(row)).toEqual(current);
  expect(document.activeElement).toBe(filter);
  expect(document.querySelectorAll("article")).toHaveLength(1);
});
it("moves focus to the first new title even when the Show more control disappears", async () => {
  await lineup(8);
  const more = page.getByRole("button", { name: "Show more upcoming titles" }).element();
  if (!(more instanceof HTMLButtonElement)) throw Error("Missing more control");
  more.focus();
  more.click();
  await expect.element(page.getByRole("link", { name: "Train 7" })).toHaveFocus();
  expect(changing(pick(7)).length).toBeGreaterThan(0);
  expect(changing(pick(1))).toHaveLength(0);
});

it.each([false, true])(
  "keeps the next label and artwork hit area clear, taller card %s",
  async (taller) => {
    const { button, save } = await lineup();
    const nextHeading = pick(2).querySelector("h3");
    if (taller && nextHeading) nextHeading.style.minHeight = "96px";
    button.focus();
    button.click();
    save.resolve();
    await save.promise;
    const next = pick(2);
    const label = next.querySelector(".discover-dismiss");
    const hit = next.querySelector(".story-hit");
    const frame = next.querySelector(".discover-art");
    const remnant = document.querySelector(".lineup-cut");
    if (!label || !hit || !frame || !remnant) throw Error("Missing successor");
    const box = label.getBoundingClientRect();
    expect.soft(remnant.getBoundingClientRect().top).toBeGreaterThanOrEqual(box.bottom - 3);
    expect.soft(hit.getBoundingClientRect().top).toBe(frame.getBoundingClientRect().top);
    expect.soft(getComputedStyle(remnant).pointerEvents).toBe("none");
    hit.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect.soft(changing(next)).toHaveLength(0);
    expect.soft(remnant.isConnected).toBe(false);
  },
);

it("a held dismissal never adds the next series but a fresh Enter can", async () => {
  const { button, save, add, dismiss } = await lineup(2, true);
  button.focus();
  save.resolve();
  await userEvent.keyboard("{Enter>3/}");
  expect(dismiss).toHaveBeenCalledTimes(1);
  expect(add).not.toHaveBeenCalled();
  await expect.element(page.getByRole("button", { name: "Add Train 2" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(add).toHaveBeenCalledExactlyOnceWith(2, 2);
});
