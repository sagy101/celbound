import { useState } from "react";
import { expect, it, onTestFinished } from "vitest";
import { page, userEvent } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import { Shell } from "../../ui/shell";
import { mount, series } from "../show/components/catalog-fixture";
import { useWatchFeedback, WatchFeedback } from "../show/components/watch-feedback";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

const watch = page.getByRole("button", { name: "Watch S01E02 · Fox Lantern" });
const undo = page
  .getByRole("group", { name: /Fox Lantern/ })
  .getByRole("button", { name: "Undo", exact: true });
const clear = page.getByRole("button", { name: "Clear filters" });

it.each([
  "keyboard",
  "stacked",
  "pointer save",
  "pointer undo",
  "moved on",
  "cleared",
  "other episode",
  "left during save",
])("returns from an empty Watching shelf after %s", async (action) => {
  await page.viewport(390, 844);
  const held = deferred<undefined>();
  const saving = deferred<undefined>();
  const keyboard = action === "keyboard" || action === "stacked";
  let feedback!: ReturnType<typeof useWatchFeedback>;
  function Shelf() {
    feedback = useWatchFeedback();
    const [saved, setSaved] = useState(false);
    const [episode, setEpisode] = useState(2);
    const show = series("Fox Lantern", { status: saved ? "caught-up" : "watching" });
    const facts = showFacts(show, "2026-12-14");
    const gap = { id: episode, season: 1, episode, version: { addedAt: "2025", changedAt: null } };
    const spine = { watch: saved ? null : gap, unwatch: null };
    return (
      <Library
        shows={[{ show, facts, spine }]}
        actions={{
          save: async () => {
            await saving.promise;
            setSaved(true);
            return { undoToken: "proof", milestone: "caught-up" };
          },
          restore: async () => {
            await held.promise;
            if (action === "other episode") setEpisode(1);
            setSaved(false);
            return { restored: 1, skipped: 0 };
          },
        }}
      />
    );
  }
  onTestFinished(
    mount(
      <Shell path="/library" date="2026-12-14">
        <WatchFeedback chapter="/library">
          <Shelf />
        </WatchFeedback>
      </Shell>,
    ),
  );
  await page.getByLabelText("Show status").selectOptions("watching");
  await page.getByRole("button", { name: "Spines" }).click();
  if (action === "stacked") {
    feedback.finish("/show/22", {
      kind: "saved",
      message: "S01E01 watched · Night Parcel",
      undo: () => {
        throw Error("Wrong receipt");
      },
    });
    await expect.element(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
  }
  if (action === "pointer save") await watch.click();
  else {
    watch.element().focus();
    await userEvent.keyboard("{Enter}");
  }
  if (action === "left during save") {
    await expect.element(watch).toBeDisabled();
    const sort = page.getByLabelText("Sort by").element();
    sort.focus();
    sort.blur();
  }
  saving.resolve(undefined);
  await expect.element(clear).toBeVisible();
  await expect.element(undo).toBeEnabled();
  if (keyboard) {
    expect.soft(undo.element()).toHaveFocus();
    const repeat = new KeyboardEvent("keydown", {
      key: "Enter",
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    undo.element().dispatchEvent(repeat);
    expect(repeat.defaultPrevented).toBe(true);
    await expect.element(undo).toBeEnabled();
  }
  if (action === "pointer save" || action === "left during save")
    expect(undo.element()).not.toHaveFocus();
  if (action === "cleared") await clear.click();
  if (action === "pointer undo") await undo.click();
  else {
    undo.element().focus();
    await userEvent.keyboard("{Enter}");
  }
  await expect.element(page.getByText(/Restoring watch history…/)).toBeVisible();
  if (action === "moved on") {
    clear.element().focus();
    clear.element().blur();
  }
  held.resolve(undefined);
  const restored = page.getByRole("button", { name: /^Watch S01E0[12] · Fox Lantern$/ });
  await expect.element(restored).toBeEnabled();
  if (keyboard) await expect.element(watch, { timeout: 500 }).toHaveFocus();
  else expect(restored.element()).not.toHaveFocus();
});
