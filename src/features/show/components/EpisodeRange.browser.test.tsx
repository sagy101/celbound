import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { episode, mount, series } from "./catalog-fixture";
import { ShowPage } from "./ShowPage";
import "../../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
});
const train = series("Night train", {
  episodes: [
    episode(9, { seasonNumber: 0 }),
    episode(1, { watched: true }),
    episode(2),
    episode(3, { seasonNumber: 2, episodeNumber: 1, watched: true }),
    episode(4, { seasonNumber: 2, episodeNumber: 3, airDate: "2099-01-04" }),
    episode(5, { seasonNumber: 2, episodeNumber: 4 }),
  ],
});
const trigger = page.getByRole("button", { name: "Mark through… · Season 2", exact: true });
const chooser = page.getByRole("combobox", { name: "Last episode" });
const dialog = page.getByRole("dialog", { name: "Mark through · Season 2" });
const confirm = page.getByRole("button", { name: "Mark through S02E03", exact: true });
it("offers one range per regular season and shows earlier seasons, gaps and exclusions before writing", async () => {
  const change = vi.fn().mockResolvedValue({ undoToken: "receipt" });
  cleanup = mount(<ShowPage show={train} onChange={change} today="2026-12-16" />);
  await page.getByRole("button", { name: /^Season 2 / }).click();
  expect(page.getByRole("button", { name: /Mark through/ }).all()).toHaveLength(1);
  await trigger.click();
  await expect.element(chooser).toHaveFocus();
  await expect.element(chooser).toHaveValue("");
  await expect
    .element(dialog.getByRole("button", { name: "Mark through", exact: true }))
    .toBeDisabled();
  await chooser.selectOptions("S02E03");
  await expect.element(dialog.getByText("S01E01 through S02E03 · 4 episodes")).toBeVisible();
  await expect.element(dialog.getByText("2 to mark watched · 2 already watched")).toBeVisible();
  await expect
    .element(dialog.getByText("Includes earlier seasons. Excludes specials."))
    .toBeVisible();
  await expect.element(dialog.getByText(/1 unaired episode/)).toBeVisible();
  expect(change).not.toHaveBeenCalled();
  await confirm.click();
  expect(change).toHaveBeenCalledExactlyOnceWith({
    kind: "upTo",
    seasonNumber: 2,
    episodeNumber: 3,
  });
  await expect.element(trigger).toHaveFocus();
  await page.getByRole("button", { name: "Undo" }).click();
  expect(change).toHaveBeenLastCalledWith({ kind: "restore", token: "receipt" });
});
it("cancels with Escape or Cancel and starts fresh after each dismissal", async () => {
  const change = vi.fn();
  cleanup = mount(<ShowPage show={train} onChange={change} />);
  await page.getByRole("button", { name: /^Season 2 / }).click();
  for (const key of ["Escape", "Cancel"]) {
    await trigger.click();
    await expect.element(chooser).toHaveValue("");
    await chooser.selectOptions("S02E01");
    await expect.element(dialog.getByText(/1 to mark watched/)).toBeVisible();
    if (key === "Escape") await userEvent.keyboard("{Escape}");
    else await page.getByRole("button", { name: "Cancel" }).click();
    await expect.element(trigger).toHaveFocus();
  }
  expect(change).not.toHaveBeenCalled();
});

it("lists a shared episode number once, counts both entries and disables an unchanged range", async () => {
  const change = vi.fn();
  const episodes = [
    episode(1, { watched: true }),
    episode(2),
    episode(3, { episodeNumber: 2, airDate: null }),
  ];
  cleanup = mount(<ShowPage show={{ ...train, episodes }} onChange={change} />);
  await page.getByRole("button", { name: "Mark through… · Season 1" }).click();
  const shared = chooser.getByRole("option", { name: /^S01E02 / });
  expect(shared.all()).toHaveLength(1);
  expect(shared.element().textContent).toBe("S01E02 · 2 entries");
  await chooser.selectOptions("S01E01");
  await expect.element(page.getByRole("button", { name: "Mark through S01E01" })).toBeDisabled();
  await chooser.selectOptions("S01E02");
  await expect.element(page.getByText("S01E01 through S01E02 · 3 episodes")).toBeVisible();
  await expect.element(page.getByText("2 to mark watched · 1 already watched")).toBeVisible();
  await expect
    .element(page.getByText(/1 episode without an air date/), { timeout: 500 })
    .toBeVisible();
  expect(change).not.toHaveBeenCalled();
});
