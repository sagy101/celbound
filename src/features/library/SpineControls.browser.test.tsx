import { useState } from "react";
import { afterEach, it, expect, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import { mount, series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";
const show = series("Midnight Reader", { tmdbId: 17 });
const gap = { addedAt: "2025", changedAt: null };
const seen = { addedAt: "2025", changedAt: "2026" };
const spine = {
  watch: { id: 102, season: 1, episode: 2, version: gap },
  unwatch: { id: 101, season: 1, episode: 1, version: seen },
};
const facts = showFacts(show, "2026-12-14");
let cleanup: () => void;
afterEach(() => {
  cleanup();
});
function setup(another = false) {
  let resolve!: () => void;
  const saved = new Promise<void>((done) => {
    resolve = done;
  });
  const save = vi.fn(async () => {
    await saved;
    return { undoToken: "proof", milestone: null };
  });
  const restore = vi.fn(() => Promise.resolve({ restored: 1, skipped: 0 }));
  const shows = [{ show, facts, spine }];
  if (another) shows.push({ show: { ...show, tmdbId: 18, name: "Sunrise Reader" }, facts, spine });
  cleanup = mount(<Library shows={shows} actions={{ save, restore }} />);
  return { save, restore, resolve };
}
const watch = page.getByRole("button", { name: "Watch S01E02 · Midnight Reader" });
const unwatch = page.getByRole("button", { name: "Unwatch S01E01 · Midnight Reader" });
const spines = page.getByRole("button", { name: "Spines" });
it.each(["Spines", "Posters"])("opens the %s title on a held edge click", async (layout) => {
  await page.viewport(360, 800);
  const { save } = setup();
  const control = page.getByRole("button", { name: layout });
  await control.click();
  await document.fonts.ready;
  const title = page.getByRole("link", { name: /Midnight Reader/ });
  const link = title.element();
  const box = link.getBoundingClientRect();
  const position = layout === "Spines" ? { x: 4, y: box.height / 2 } : { x: box.width / 2, y: 2 };
  const open = vi.fn((event: Event) => {
    event.preventDefault();
  });
  link.addEventListener("click", open);
  // Send one stationary press. A retried click can follow a moving link.
  await title.click({ position, delay: 250, force: true });
  expect(open).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();

  await title.hover();
  await Promise.all(link.getAnimations().map((animation) => animation.finished));
  expect(link.getBoundingClientRect().toJSON()).toEqual(box.toJSON());
  await control.hover();
  page.getByLabelText("Sort by").element().focus();
  await userEvent.tab();
  await expect.element(title).toHaveFocus();
  await Promise.all(link.getAnimations().map((animation) => animation.finished));
  expect(link.getBoundingClientRect().toJSON()).toEqual(box.toJSON());
});

it.each([320, 390, 1440])(
  "offers both single-episode actions without covering the title at %i",
  async (width) => {
    await page.viewport(width, 844);
    const { save, restore, resolve } = setup();
    await expect.element(watch).not.toBeInTheDocument();
    await spines.click();
    await document.fonts.ready;
    for (const action of [watch, unwatch]) {
      await expect.element(action, { timeout: 500 }).toBeVisible();
      const button = action.element();
      const rect = button.getBoundingClientRect();
      expect(rect.height).toBeGreaterThanOrEqual(44);
      expect(rect.right).toBeLessThanOrEqual(width);
      expect(button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + 22))).toBe(
        true,
      );
    }
    const title = page.getByRole("link", { name: /Midnight Reader/ });
    expect(title.element().getBoundingClientRect().right).toBeLessThanOrEqual(
      watch.element().getBoundingClientRect().left + 1,
    );
    title.element().focus();
    await userEvent.keyboard("{Tab}");
    await expect.element(watch).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(save).toHaveBeenCalledExactlyOnceWith({
      showId: 17,
      episodeId: 102,
      watched: true,
      expected: { ...gap, season: 1, episode: 2 },
    });
    await expect.element(unwatch).toBeDisabled();
    await expect.element(page.getByText(/Saving.*S01E02/).first()).toBeVisible();
    resolve();
    await page.getByRole("button", { name: /Undo/ }).click();
    expect(restore).toHaveBeenCalledExactlyOnceWith("proof");
    await expect.element(unwatch).toBeEnabled();
    await unwatch.click();
    expect(save).toHaveBeenLastCalledWith({
      showId: 17,
      episodeId: 101,
      watched: false,
      expected: { ...seen, season: 1, episode: 1 },
    });
  },
);
it.each([false, true])(
  "keeps keyboard Undo on the original spine unless focus moved (%s)",
  async (moved) => {
    await page.viewport(390, 844);
    const { restore, resolve } = setup();
    let release!: () => void;
    restore.mockReturnValueOnce(
      new Promise((done) => {
        release = () => {
          done({ restored: 1, skipped: 0 });
        };
      }),
    );
    await spines.click();
    watch.element().focus();
    await userEvent.keyboard("{Enter}");
    resolve();
    const undo = page.getByRole("button", { name: "Undo" });
    await expect.element(undo).toBeEnabled();
    undo.element().focus();
    await userEvent.keyboard("{Enter}");
    if (moved) spines.element().focus();
    release();
    await expect.element(page.getByText("Watch history restored")).toBeVisible();
    await expect.element(moved ? spines : watch, { timeout: 500 }).toHaveFocus();
  },
);

async function failedUndo(undoBy: "keyboard" | "pointer", another: boolean) {
  const { save, restore, resolve } = setup(another);
  save.mockResolvedValueOnce({ undoToken: "midnight", milestone: null });
  const held = deferred<{ restored: number; skipped: number }>();
  restore.mockRejectedValueOnce(Error("offline")).mockReturnValueOnce(held.promise);
  await spines.click();
  await expect.element(watch).toBeEnabled();
  watch.element().focus();
  await userEvent.keyboard("{Enter}");
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect.element(undo).toBeEnabled();
  if (undoBy === "keyboard") {
    undo.element().focus();
    await userEvent.keyboard("{Enter}");
  } else await undo.click();

  const retry = page.getByRole("button", { name: "Retry undo" });
  await expect.element(retry).toHaveFocus();
  return { save, restore, resolve, held, retry };
}

it.each([
  ["pointer", "keyboard", "none"],
  ["keyboard", "pointer", "none"],
  ["pointer", "pointer", "none"],
  ["pointer", "pointer", "status"],
  ["pointer", "keyboard", "status"],
  ["pointer", "keyboard", "repeat"],
  ["pointer", "keyboard", "focus"],
  ["keyboard", "keyboard", "blur"],
] as const)(
  "respects %s Undo followed by %s Retry undo and later input (%s)",
  async (undoBy, retryBy, movement) => {
    await page.viewport(390, 844);
    const moved = movement === "focus" || movement === "blur";
    const { save, restore, held, retry } = await failedUndo(undoBy, moved);
    if (retryBy === "pointer") await retry.click();
    else await userEvent.keyboard(movement === "repeat" ? "{Enter>3/}" : "{Enter}");
    await expect.element(watch).toBeDisabled();
    const other = page.getByRole("button", { name: "Watch S01E02 · Sunrise Reader" });
    if (movement === "status") {
      const top = window.scrollY;
      await page.getByText("Restoring watch history…").click();
      expect(document.activeElement).toBe(document.body);
      expect(window.scrollY).toBe(top);
    }
    if (moved) {
      other.element().focus();
      expect(other.element()).toHaveFocus();
      if (movement === "blur") {
        other.element().blur();
        expect(document.activeElement).toBe(document.body);
      }
    }
    held.resolve({ restored: 1, skipped: 0 });
    await expect.element(page.getByText("Watch history restored")).toBeVisible();
    await expect.element(watch).toBeEnabled();
    expect(save).toHaveBeenCalledOnce();
    expect(restore.mock.calls).toEqual([["midnight"], ["midnight"]]);

    const receipt = retryBy === "pointer" || movement === "status";
    if (receipt || movement === "blur")
      expect.soft(document.activeElement === document.body).toBe(true);
    else expect.soft(moved ? other.element() : watch.element()).toHaveFocus();
    await userEvent.tab();
    const next = receipt
      ? page.getByRole("button", { name: "Dismiss" })
      : moved
        ? page.getByRole("button", { name: "Unwatch S01E01 · Sunrise Reader" })
        : unwatch;
    await expect.element(next, { timeout: 500 }).toHaveFocus();
  },
);

it("keeps an earlier keyboard save from reclaiming focus after pointer Retry undo", async () => {
  await page.viewport(390, 844);
  const { save, restore, resolve, held, retry } = await failedUndo("keyboard", true);
  const other = page.getByRole("button", { name: "Watch S01E02 · Sunrise Reader" });
  other.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(other).toBeDisabled();
  await retry.click();
  await expect.element(watch).toBeDisabled();
  expect(restore.mock.calls).toEqual([["midnight"], ["midnight"]]);

  // Finish the earlier save while Retry undo still owns the newer action.
  resolve();
  await expect.element(other).toBeEnabled();
  expect(watch.element()).toBeDisabled();
  expect.soft(document.activeElement?.closest("[data-volume]")).toBeNull();
  held.resolve({ restored: 1, skipped: 0 });
  await expect.element(watch).toBeEnabled();
  expect.soft(document.activeElement?.closest("[data-volume]")).toBeNull();
  expect(save.mock.calls).toEqual([
    [expect.objectContaining({ showId: 17, watched: true })],
    [expect.objectContaining({ showId: 18, watched: true })],
  ]);
});

it("keeps the row on a rejected write, and retries the same episode", async () => {
  const { save, resolve } = setup();
  save.mockRejectedValueOnce(new Error("busy"));
  await spines.click();
  await expect.element(unwatch, { timeout: 500 }).toBeVisible();
  await unwatch.click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Couldn’t save S01E01. Check the latest episode and retry.");
  await expect.element(page.getByRole("link", { name: /Midnight Reader/ })).toBeVisible();
  resolve();
  await page.getByRole("button", { name: /Retry/ }).click();
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
});

it("only stamps the confirmed volume and reverses the print on Undo", async () => {
  const { resolve } = setup();
  await spines.click();
  await watch.click();
  const row = watch.element().closest("li");
  if (!row) throw Error("Missing spine");
  const ink = () => row.getAnimations({ subtree: true }).filter((a) => a.id.startsWith("watch-"));
  expect(ink()).toHaveLength(0);
  resolve();
  const undo = page.getByRole("button", { name: "Undo" });
  await expect.element(undo).toBeVisible();
  expect(ink().some((a) => a.id === "watch-ink")).toBe(true);
  await undo.click();
  await expect.element(page.getByText("Watch history restored")).toBeVisible();
  expect(ink().some((a) => a.id === "watch-lift")).toBe(true);
});

it.each([320, 390])(
  "keeps title, progress and episode actions legible with doubled text at %i",
  async (width) => {
    await page.viewport(width, 844);
    const previous = document.documentElement.style.fontSize;
    try {
      document.documentElement.style.fontSize = "200%";
      setup();
      await spines.click();
      await document.fonts.ready;
      const tab = spines.element();
      const group = tab.parentElement;
      if (!group) throw Error("Missing layout switch");
      await Promise.allSettled(group.getAnimations({ subtree: true }).map((a) => a.finished));
      const inset = new DOMMatrix(getComputedStyle(group, "::before").transform).m41;
      expect
        .soft(group.getBoundingClientRect().x + inset)
        .toBeCloseTo(tab.getBoundingClientRect().left, 0);
      const link = page.getByRole("link", { name: /Midnight Reader/ }).element();
      for (const node of [
        link,
        ...link.querySelectorAll(".library-state,.library-progress,.library-caption"),
        watch.element(),
        unwatch.element(),
      ]) {
        expect.soft(node.scrollWidth).toBeLessThanOrEqual(node.clientWidth + 1);
        expect.soft(node.getBoundingClientRect().right).toBeLessThanOrEqual(width);
      }
      expect(link.querySelector("h3")?.getBoundingClientRect().width).toBeGreaterThan(125);
    } finally {
      document.documentElement.style.fontSize = previous;
    }
  },
);

it.each([70, 465])(
  "with %i volumes, keeps the reader on the same shelf when a deep volume becomes the most recent",
  async (length) => {
    await page.viewport(390, 844);
    const entries = Array.from({ length }, (_, i) => ({
      show: {
        ...show,
        name: "Night " + String(i).padStart(3, "0"),
        tmdbId: i + 1,
        lastActivityAt: "2026-01-01",
      },
      facts,
      spine,
    }));
    function Shelf() {
      const [rows, setRows] = useState(entries);
      return (
        <Library
          shows={rows}
          actions={{
            save: async ({ showId }) => {
              await new Promise<void>((done) => window.setTimeout(done, 80));
              setRows((current) =>
                current.map((entry) =>
                  entry.show.tmdbId === showId
                    ? { ...entry, show: { ...entry.show, lastActivityAt: "2026-12-14" } }
                    : entry,
                ),
              );
              return Promise.resolve({ undoToken: "receipt", milestone: null });
            },
            restore: () => Promise.resolve({ restored: 1, skipped: 0 }),
          }}
        />
      );
    }
    cleanup = mount(<Shelf />);
    await document.fonts.ready;
    const cover = page.getByRole("link", { name: /Night 044/ });
    cover.element().scrollIntoView({ block: "center" });
    await spines.click();
    const bookmark = document.querySelector("#shelf-bookmark h3")?.textContent;
    if (!bookmark) throw Error("Missing bookmark");
    const action = page.getByRole("button", { name: "Watch S01E02 · " + bookmark, exact: true });
    await expect.element(action, { timeout: 500 }).toBeVisible();

    await new Promise(requestAnimationFrame);
    const top = scrollY;
    expect(top).toBeGreaterThan(1500);
    action.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("button", { name: "Undo" })).toBeVisible();
    await new Promise(requestAnimationFrame);
    expect(Math.abs(scrollY - top)).toBeLessThan(90);
    expect(document.querySelector(".undo-toast")?.textContent).toContain(bookmark);
    expect(document.activeElement?.closest(".library-grid")).toBeTruthy();
    await userEvent.keyboard("{Tab}");
    expect(Math.abs(scrollY - top)).toBeLessThan(100);
    await page.getByRole("button", { name: "Posters" }).click();
    expect(scrollY).toBeGreaterThan(1500);
    expect(document.querySelector("#shelf-bookmark h3")?.textContent).not.toBe(bookmark);
  },
);

it.each(["changed", "unversioned"])(
  "refreshes the %s target for review without offering a stale retry",
  async (state) => {
    const save = vi.fn(() => Promise.resolve({ conflict: true } as const));
    const restore = () => Promise.resolve({ restored: 0, skipped: 0 });
    const refresh = vi.fn(() => Promise.resolve());
    const targets =
      state === "unversioned" ? { ...spine, watch: { id: 102, season: 1, episode: 2 } } : spine;
    cleanup = mount(
      <Library shows={[{ show, facts, spine: targets }]} actions={{ save, restore, refresh }} />,
    );
    await spines.click();
    await watch.click();
    await expect
      .element(page.getByRole("alert"), { timeout: 700 })
      .toHaveTextContent("Progress changed. Review the latest episode before marking it.");
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(state === "unversioned" ? 0 : 1);
    await expect.element(page.getByRole("button", { name: /Retry|Undo/ })).not.toBeInTheDocument();
    await expect.element(watch).toBeEnabled();
  },
);

it("offers Reload when a previous server cannot check the target version", async () => {
  const save = vi
    .fn()
    .mockRejectedValue(new Error('[{"code":"unrecognized_keys","keys":["expected"]}]'));
  cleanup = mount(
    <Library shows={[{ show, facts, spine }]} actions={{ save, restore: vi.fn() }} />,
  );
  await spines.click();
  await watch.click();
  await expect
    .element(page.getByRole("button", { name: "Reload" }), { timeout: 900 })
    .toBeEnabled();
  await expect.element(page.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
});
