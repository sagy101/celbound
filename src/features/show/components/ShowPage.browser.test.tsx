import { useState } from "react";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { episode, mount, series } from "./catalog-fixture";
import type { ShowChangeResult } from "./show-actions";
import { ShowPage, type ShowAction } from "./ShowPage";
import "../../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
});
const show = series("Summer Train");
const through = page.getByRole("button", { name: "Mark through… · Season 1", exact: true });
async function chooseRange(code: string) {
  through.element().focus();
  await userEvent.keyboard("{Enter}");
  await page.getByRole("combobox", { name: "Last episode" }).selectOptions(code);
  return page.getByRole("button", { name: "Mark through " + code, exact: true });
}
it.each([320, 390, 1440])(
  "opens the current season and supports watch, undo and bulk actions at %i px",
  async (width) => {
    await page.viewport(width, 844);
    const change = vi
      .fn<(a: ShowAction) => Promise<ShowChangeResult>>()
      .mockResolvedValue({ undoToken: "server-issued-receipt" });
    cleanup = mount(<ShowPage show={show} onChange={change} today="2026-12-13" />);
    await expect
      .element(page.getByRole("button", { name: /^Season 1 / }))
      .toHaveAttribute("aria-expanded", "true");
    await expect
      .element(page.getByRole("button", { name: /^Specials / }))
      .toHaveAttribute("aria-expanded", "false");
    await document.fonts.ready;
    for (const name of [
      "Mark all watched · Season 1",
      "Mark all unwatched · Season 1",
      "Mark through… · Season 1",
    ]) {
      const button = page.getByRole("button", { name, exact: true });
      await expect.element(button, { timeout: 500 }).toBeVisible();
      const box = button.element().getBoundingClientRect();
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
    }
    await page.getByRole("button", { name: "Mark S01E02 watched", exact: true }).click();
    expect(change).toHaveBeenLastCalledWith({ kind: "episode", episodeId: 2, watched: true });
    const receipt = page.getByRole("status").element();
    const seal = receipt.querySelector("svg");
    expect(seal?.getAttribute("aria-hidden")).toBe("true");
    expect(receipt.textContent).toContain("Episode marked watched");
    const undoButton = page.getByRole("button", { name: "Undo" });
    const box = undoButton.element().getBoundingClientRect();
    expect(box.right).toBeLessThanOrEqual(width);
    await undoButton.click();
    expect(change).toHaveBeenLastCalledWith({ kind: "restore", token: "server-issued-receipt" });
    const mark = page.getByRole("button", { name: "Mark S01E03 watched" });
    await mark.click({ modifiers: ["Shift"] });
    expect(change).toHaveBeenLastCalledWith({ kind: "upTo", seasonNumber: 1, episodeNumber: 3 });
    await page.getByRole("button", { name: "Mark all watched · Season 1", exact: true }).click();
    expect(change).toHaveBeenLastCalledWith({ kind: "season", seasonNumber: 1, watched: true });
    expect(page.getByRole("status").element().querySelector("svg")).toBeTruthy();
    await page.getByRole("button", { name: "Mark all unwatched · Season 1", exact: true }).click();
    expect(change).toHaveBeenLastCalledWith({ kind: "season", seasonNumber: 1, watched: false });
    expect(page.getByRole("status").element().querySelector("svg")).toBeNull();
    await page.getByRole("button", { name: "Mark S01E01 unwatched", exact: true }).click();
    await expect.element(page.getByRole("status")).toHaveTextContent("Episode marked unwatched");
    expect(page.getByRole("status").element().querySelector("svg")).toBeNull();
    await page.getByRole("button", { name: /^Specials / }).click();
    await expect.element(page.getByText("Crunchyroll", { exact: true })).toBeVisible();
    expect(page.getByRole("button", { name: /Mark through/ }).all()).toHaveLength(0);
    await page.getByRole("button", { name: "Mark all unwatched · Specials" }).click();
    expect(change).toHaveBeenLastCalledWith({ kind: "season", seasonNumber: 0, watched: false });
    await page.getByRole("button", { name: /^Specials / }).click();
    await expect.element(page.getByText("Crunchyroll", { exact: true })).not.toBeInTheDocument();
  },
);
it("manages tracking and confirms removal with keyboard escape", async () => {
  const change = vi
    .fn<(a: ShowAction) => Promise<ShowChangeResult>>()
    .mockResolvedValue({ undoToken: "server-issued-receipt" });
  cleanup = mount(<ShowPage show={show} onChange={change} />);
  await page.getByRole("button", { name: "Paused", exact: true }).click();
  expect(change).toHaveBeenLastCalledWith({ kind: "status", status: "paused" });
  await page.getByRole("button", { name: "Dropped", exact: true }).click();
  expect(change).toHaveBeenLastCalledWith({ kind: "status", status: "dropped" });
  await page.getByRole("button", { name: "Refresh metadata" }).click();
  expect(change).toHaveBeenLastCalledWith({ kind: "refresh" });
  const remove = page.getByRole("button", { name: "Remove show", exact: true });
  await remove.click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(remove).toHaveFocus();
  await remove.click();
  await page.getByRole("button", { name: "Confirm removal" }).click();
  expect(change).toHaveBeenLastCalledWith({ kind: "remove" });
});
function deferred() {
  let resolve: (result: ShowChangeResult) => void = () => {
      throw new Error("Deferred request is not initialized");
    },
    reject: (error: Error) => void = (error) => {
      throw error;
    };
  const promise = new Promise<ShowChangeResult>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
it("identifies a held episode change and undo, rolls back failures, and permits retry", async () => {
  const first = deferred(),
    reverse = deferred();
  const change = vi
    .fn<(a: ShowAction) => Promise<ShowChangeResult>>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(reverse.promise)
    .mockResolvedValue({ undoToken: "server-issued-receipt" });
  cleanup = mount(<ShowPage show={show} onChange={change} />);
  await page.getByRole("button", { name: "Mark S01E02 watched" }).click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Saving S01E02…");
  await expect.element(page.getByRole("button", { name: "Mark S01E02 unwatched" })).toBeDisabled();
  first.resolve({ undoToken: "server-issued-receipt" });
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Undoing watch change…");
  reverse.reject(new Error("Network offline"));
  await expect.element(page.getByRole("alert")).toHaveTextContent("Network offline");
  await expect
    .element(page.getByRole("button", { name: "Retry undo" }), { timeout: 750 })
    .toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(change).toHaveBeenLastCalledWith({ kind: "restore", token: "server-issued-receipt" });
});
it("restores only the watch states modified by bulk marks, including a mobile range", async () => {
  const change = vi
    .fn<(a: ShowAction) => Promise<ShowChangeResult>>()
    .mockResolvedValue({ undoToken: "server-issued-receipt" });
  cleanup = mount(<ShowPage show={show} onChange={change} />);
  await page.getByRole("button", { name: "Mark all watched · Season 1", exact: true }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  expect(change).toHaveBeenLastCalledWith({
    kind: "restore",
    token: "server-issued-receipt",
  });
  await (await chooseRange("S01E02")).click();
  await page.getByRole("button", { name: "Undo" }).click();
  expect(change).toHaveBeenLastCalledWith({
    kind: "restore",
    token: "server-issued-receipt",
  });
});
it("offers a five second undo and accepts unaired episodes", async () => {
  const change = vi
    .fn<(a: ShowAction) => Promise<ShowChangeResult>>()
    .mockResolvedValue({ undoToken: "server-issued-receipt" });
  cleanup = mount(<ShowPage show={show} onChange={change} />);
  await page.getByRole("button", { name: "Mark S01E03 watched" }).click();
  expect(change).toHaveBeenLastCalledWith({ kind: "episode", episodeId: 3, watched: true });
  await expect.element(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Undo" }), { timeout: 6500 })
    .not.toBeInTheDocument();
}, 8000);
it("handles a show with no episodes, overview or metadata and clears a manual override", async () => {
  const change = vi.fn<(a: ShowAction) => Promise<ShowChangeResult>>().mockResolvedValue(undefined);
  cleanup = mount(
    <ShowPage
      show={series("New show", {
        firstAirDate: null,
        networks: [],
        genres: [],
        episodes: [],
        overview: "",
        manualStatus: "paused",
        status: "paused",
      })}
      onChange={change}
    />,
  );
  await expect.element(page.getByText("No episodes listed yet.")).toBeVisible();
  await page.getByRole("button", { name: "Automatic" }).click();
  expect(change).toHaveBeenLastCalledWith({ kind: "status", status: null });
  await page.getByRole("button", { name: "Dismiss" }).click();
  await page.getByRole("button", { name: "Remove show", exact: true }).click();
  await page.getByRole("button", { name: "Keep show" }).click();
  expect(change).toHaveBeenCalledTimes(1);
});
it.each([
  [360, 100],
  [320, 200],
])(
  "shows one check for the whole next episode at %i px and %i percent text",
  async (width, size) => {
    await page.viewport(width, 800);
    const style = document.documentElement.style;
    const original = style.fontSize;
    style.fontSize = String(size) + "%";
    const request = deferred();
    const change = vi.fn(() => request.promise);
    const title = "A Letter from the Last Station";
    cleanup = mount(
      <ShowPage show={{ ...show, episodes: [episode(2, { name: title })] }} onChange={change} />,
    );
    try {
      await document.fonts.ready;
      const name = "Next episode · S01E02 " + title;
      const next = page.getByRole("button", { name: name + " Mark watched", exact: true });
      const button = next.element();
      if (!(button instanceof HTMLButtonElement)) throw Error("Missing Watch button");
      expect(button.innerText).not.toContain("Mark watched");
      expect(button.innerText).not.toContain("Saving…");
      const copy = button.querySelector("strong");
      if (!copy) throw Error("Missing episode title");
      expect(copy.clientWidth).toBeGreaterThan(button.clientWidth / 2);
      const checks = button.querySelectorAll("svg");
      expect(checks).toHaveLength(1);
      expect(checks[0]).toBeVisible();
      const height = button.getBoundingClientRect().height;
      expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth);
      button.focus();
      await userEvent.keyboard("{Enter>2/}");
      await expect
        .element(page.getByRole("button", { name: name + " Saving…", exact: true }))
        .toBeDisabled();
      expect(button.innerText).toContain("Saving…");
      expect(checks[0]).not.toBeVisible();
      expect(button.getBoundingClientRect().height).toBe(height);
      expect(change).toHaveBeenCalledExactlyOnceWith({
        kind: "episode",
        episodeId: 2,
        watched: true,
      });
      request.resolve({ undoToken: "receipt" });
      await expect.element(page.getByRole("button", { name: "Undo" })).toBeEnabled();
    } finally {
      style.fontSize = original;
    }
  },
);

it("rolls back the one-tap optimistic change when the save fails", async () => {
  const request = deferred();
  const change = vi
    .fn<(a: ShowAction) => Promise<ShowChangeResult>>()
    .mockReturnValueOnce(request.promise)
    .mockResolvedValue({ undoToken: "server-issued-receipt" });
  cleanup = mount(<ShowPage show={show} onChange={change} />);
  await page.getByRole("button", { name: /Next episode .*Mark watched/ }).click();
  await expect.element(page.getByRole("button", { name: "Mark S01E02 unwatched" })).toBeDisabled();
  request.reject(new Error("Try again after reconnecting."));
  await expect.element(page.getByRole("alert")).toHaveTextContent("Try again after reconnecting.");
  await page.getByRole("button", { name: "Mark S01E02 watched" }).click();
  expect(change).toHaveBeenCalledTimes(2);
});

it("leaves undo unavailable when the server reports a change already made by another tab", async () => {
  const change = vi
    .fn<(a: ShowAction) => Promise<ShowChangeResult>>()
    .mockResolvedValue({ undoToken: null });
  cleanup = mount(<ShowPage show={show} onChange={change} />);
  await page.getByRole("button", { name: "Mark S01E02 watched" }).click();
  await expect.element(page.getByText("Watch status unchanged.")).toBeVisible();
  expect(page.getByRole("button", { name: "Undo", exact: true }).all()).toHaveLength(0);
});

it.each([
  ["Paused", "Setting status to paused…", "Tracking status updated"],
  ["Refresh metadata", "Refreshing metadata…", "Metadata refreshed"],
  ["Remove show", "Removing show…", "Show removed"],
])("keeps %s accessible during a held save and retry", async (action, saving, done) => {
  const held = deferred();
  const change = vi
    .fn<(a: ShowAction) => Promise<ShowChangeResult>>()
    .mockReturnValueOnce(held.promise)
    .mockResolvedValue(undefined);
  cleanup = mount(<ShowPage show={show} onChange={change} />);
  const control = page.getByRole("button", { name: action, exact: true });
  async function submit() {
    control.element().focus();
    await userEvent.keyboard("{Enter}");
    if (action === "Remove show") {
      page.getByRole("button", { name: "Confirm removal" }).element().focus();
      await userEvent.keyboard("{Enter}");
    }
  }
  await submit();
  await expect.element(page.getByRole("status")).toHaveTextContent(saving);
  await expect.element(control).toBeDisabled();
  await userEvent.keyboard("{Enter}");
  expect(change).toHaveBeenCalledTimes(1);
  held.reject(new Error("Connection interrupted"));
  await expect.element(page.getByRole("alert")).toHaveTextContent("Connection interrupted");
  await expect.element(control, { timeout: 750 }).toHaveFocus();
  await submit();
  await expect.element(page.getByRole("status")).toHaveTextContent(done);
  expect(change).toHaveBeenCalledTimes(2);
});

it("restores the season range command when a range update fails and respects user focus during a season save", async () => {
  const range = deferred(),
    season = deferred();
  const change = vi
    .fn<(a: ShowAction) => Promise<ShowChangeResult>>()
    .mockReturnValueOnce(range.promise)
    .mockReturnValueOnce(season.promise);
  cleanup = mount(<ShowPage show={show} onChange={change} />);
  (await chooseRange("S01E02")).element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("status")).toHaveTextContent("Marking through S01E02…");
  range.reject(new Error("Offline"));
  await expect.element(page.getByRole("alert")).toHaveTextContent("Offline");
  await expect.element(through, { timeout: 750 }).toHaveFocus();
  const seasonButton = page.getByRole("button", {
    name: "Mark all watched · Season 1",
    exact: true,
  });
  await seasonButton.click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Updating season 1…");
  await expect.element(seasonButton).toBeDisabled();
  await expect.element(through).toBeDisabled();
  const tab = page.getByRole("button", { name: /^Specials / });
  tab.element().focus();
  season.resolve({ undoToken: "receipt" });
  await expect.element(page.getByRole("status")).toHaveTextContent("Season updated");
  await expect.element(tab).toHaveFocus();
});
it("keeps the watch action above a long synopsis and lets the reader expand it", async () => {
  await page.viewport(390, 844);
  const overview = "The last train arrives at dawn. ".repeat(40).trim();
  cleanup = mount(<ShowPage show={{ ...show, overview }} today="2026-12-13" onChange={vi.fn()} />);
  const next = page.getByRole("button", { name: /Next episode .*Mark watched/ });
  expect(next.element().getBoundingClientRect().bottom).toBeLessThan(770);
  const about = page.getByText("About this series", { exact: true });
  about.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText(overview)).toBeVisible();
});

it("keeps the submitting episode and season in place when the next episode crosses a season boundary", async () => {
  const request = deferred();
  const change = vi.fn(() => request.promise);
  const episodes = [episode(1), episode(2, { seasonNumber: 2 })];
  cleanup = mount(<ShowPage show={{ ...show, episodes }} onChange={change} />);
  const tick = page.getByRole("button", { name: "Mark S01E01 watched", exact: true });
  tick.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("button", { name: "Jump to S02E02" })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Mark S01E01 unwatched", exact: true }), {
      timeout: 500,
    })
    .toBeDisabled();
  request.reject(new Error("Offline"));
  await expect.element(tick, { timeout: 500 }).toHaveFocus();
});

it("explains scope, returns to the range control and only marks once for held Enter", async () => {
  const change = vi.fn(() => Promise.resolve({ undoToken: "receipt" }));
  cleanup = mount(<ShowPage show={show} onChange={change} />);

  await expect
    .element(through, { timeout: 500 })
    .toHaveAccessibleDescription(/earlier episodes.*specials/i);
  const all = page.getByRole("button", { name: "Mark all watched · Season 1" });
  await expect.element(all).toHaveAccessibleDescription(/including unaired/i);
  const range = await chooseRange("S01E03");
  await expect.element(range).toHaveAccessibleDescription(/S01E01 through S01E03.*specials/i);
  range.element().focus();
  await userEvent.keyboard("{Enter>3/}");
  await expect.element(through).toHaveFocus();
  expect(change).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledWith({ kind: "upTo", seasonNumber: 1, episodeNumber: 3 });
});

it("keeps keyboard focus clear of the watch source on narrow screens", async () => {
  await page.viewport(320, 568);
  cleanup = mount(<ShowPage show={show} onChange={vi.fn()} />);
  await document.fonts.ready;
  page.getByRole("button", { name: "Mark S01E01 unwatched" }).element().focus();
  await userEvent.keyboard("{Tab}");
  const mark = page.getByRole("button", { name: "Mark S01E02 watched" });
  await expect.element(mark).toHaveFocus();
  const style = getComputedStyle(mark.element());
  const edge =
    mark.element().getBoundingClientRect().top -
    parseFloat(style.outlineWidth) -
    parseFloat(style.outlineOffset);
  const source = page.getByText("Import", { exact: true }).element();
  expect(edge).toBeGreaterThanOrEqual(source.getBoundingClientRect().bottom);
});

it("keeps watch, removal and vote commands distinct from underlined links", async () => {
  await page.viewport(320, 568);
  cleanup = mount(<ShowPage show={show} onChange={vi.fn()} />);
  async function check(name: string | RegExp) {
    const label = page.getByRole("button", { name, exact: true });
    const button = label.element();
    const box = button.getBoundingClientRect();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.right).toBeLessThanOrEqual(innerWidth);
    expect.soft(getComputedStyle(label.element()).textDecorationLine).toBe("none");
    button.focus();
    await label.hover();
    expect.soft(getComputedStyle(label.element()).textDecorationLine).toBe("none");
  }
  await check(/Next episode .*Mark watched/);
  await check("Remove show");
  cleanup();
  cleanup = mount(
    <ShowPage
      show={{ ...show, status: "completed", episodes: [] }}
      onChange={vi.fn()}
      finish={{ vote: { choice: "up", revision: 1 }, save: vi.fn() }}
    />,
  );
  for (const name of ["More like this", "Less like this"]) {
    const thumb = page.getByRole("button", { name });
    await thumb.hover();
    const rect = thumb.element().getBoundingClientRect();
    expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(44);
    expect(getComputedStyle(thumb.element()).textDecorationLine).toBe("none");
  }
  await expect.element(page.getByRole("button", { name: "Clear vote" })).not.toBeInTheDocument();
});

it("allows the final maintenance command to scroll clear of Undo", async () => {
  await page.viewport(320, 568);
  cleanup = mount(
    <main className="issue">
      <ShowPage show={show} onChange={() => Promise.resolve({ undoToken: "receipt" })} />
    </main>,
  );
  await (await chooseRange("S01E02")).click();
  const undo = page.getByRole("button", { name: "Undo" });
  await expect.element(undo).toBeVisible();
  const remove = page.getByRole("button", { name: "Remove show" }).element();
  remove.scrollIntoView({ block: "end" });
  expect(remove.getBoundingClientRect().bottom).toBeLessThan(
    undo.element().getBoundingClientRect().top,
  );
});

it("confirms removal against the copy shown when the dialog opened", async () => {
  const first = vi.fn().mockResolvedValue(undefined);
  const replacement = vi.fn().mockResolvedValue(undefined);
  let refresh!: () => void;
  function Reader() {
    const [replaced, setReplaced] = useState(false);
    refresh = () => {
      setReplaced(true);
    };
    return (
      <ShowPage
        show={replaced ? { ...show, addedAt: "2026" } : show}
        onChange={replaced ? replacement : first}
      />
    );
  }
  cleanup = mount(<Reader />);
  await page.getByRole("button", { name: "Remove show", exact: true }).click();
  flushSync(refresh);
  await page.getByRole("button", { name: "Confirm removal" }).click();
  expect(replacement).not.toHaveBeenCalled();
  expect(first).toHaveBeenCalledWith({ kind: "remove" });
});

it("offers Reload when a previous server cannot check the pending Show revision", async () => {
  const change = vi
    .fn()
    .mockRejectedValue(new Error('[{"code":"invalid_type","path":["action"]}]'));
  cleanup = mount(<ShowPage show={show} onChange={change} />);
  await page.getByRole("button", { name: "Mark S01E02 watched", exact: true }).click();
  await expect
    .element(page.getByRole("button", { name: "Reload" }), { timeout: 900 })
    .toBeEnabled();
  expect(page.getByRole("alert").element().textContent).not.toContain("invalid_type");
});

it("offers Reload when the read after a partial Undo fails without retrying the token", async () => {
  let reject!: () => void;
  const refresh = new Promise<void>((_, fail) => {
    reject = () => {
      fail(new Error("Offline"));
    };
  });
  const change = vi
    .fn<(a: ShowAction) => Promise<ShowChangeResult>>()
    .mockResolvedValueOnce({ undoToken: "receipt" })
    .mockResolvedValueOnce({ undo: { restored: 1, skipped: 1 }, refresh });
  cleanup = mount(<ShowPage show={show} onChange={change} />);
  const mark = page.getByRole("button", { name: "Mark all watched · Season 1", exact: true });
  await mark.click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect
    .element(page.getByText("Restored watch history and kept newer changes."))
    .toBeVisible();
  await expect.element(mark, { timeout: 700 }).toBeDisabled();
  reject();
  await expect.element(page.getByRole("button", { name: "Reload", exact: true })).toBeEnabled();
  await expect.element(mark).toBeDisabled();
  await expect.element(page.getByRole("button", { name: "Retry undo" })).not.toBeInTheDocument();
  expect(change).toHaveBeenCalledTimes(2);
});
