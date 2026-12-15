import { useState } from "react";
import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { WatchFeedback } from "../show/components/watch-feedback";
import { deferred } from "../../tests/deferred";
import { makeFeed } from "./feed";
import { Home } from "./Home";
import "../../ui/tokens.css";

it("keeps a confirmed card inactive across Back until the same episode has a fresh revision", async () => {
  const reload = deferred<undefined>();
  const save = vi.fn(() =>
    Promise.resolve({ undoToken: "receipt", milestone: null, refresh: reload.promise }),
  );
  const shows = [
    series("Moon", { episodes: [episode(2), episode(3)] }),
    series("Sun", { tmdbId: 8, episodes: [episode(4)] }),
  ];
  let visit!: (home: boolean) => void;
  let refresh!: () => void;
  function Reader() {
    const [home, setHome] = useState(true);
    const [revision, update] = useState("");
    visit = setHome;
    refresh = () => {
      update("99fd97f0-46df-48fc-b14d-d2f2584f0565");
    };
    const revisions = revision ? new Map([[7, revision]]) : undefined;
    return home ? (
      <Home feed={makeFeed(shows, "2026-01-01", null, revisions)} save={save} restore={vi.fn()} />
    ) : (
      <button>Library</button>
    );
  }
  const cleanup = mount(
    <WatchFeedback>
      <Reader />
    </WatchFeedback>,
  );
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const moon = page.getByRole("button", { name: /Mark Moon season 1 episode 2 watched/ });
    await moon.click();
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await expect.element(undo).toBeEnabled();
    await expect.element(moon, { timeout: 500 }).toBeDisabled();
    expect(page.getByRole("status").all()).toHaveLength(1);
    await expect.element(page.getByRole("button", { name: /Mark Sun/ })).toBeEnabled();
    visit(false);
    await expect.element(page.getByRole("button", { name: "Library" })).toBeVisible();
    visit(true);
    await expect.element(moon).toBeDisabled();
    await expect.element(undo).toBeEnabled();
    await vi.advanceTimersByTimeAsync(5100);
    await expect.element(undo).not.toBeInTheDocument();
    await expect.element(moon, { timeout: 500 }).toBeDisabled();
    refresh();
    reload.resolve(undefined);
    await expect.element(moon).toBeEnabled();
    await moon.click();
    expect(save.mock.calls).toHaveLength(2);
  } finally {
    vi.useRealTimers();
    cleanup();
  }
});

it("keeps Retry undo when the refresh is still pending", async () => {
  const reload = deferred<undefined>();
  const save = vi.fn(() =>
    Promise.resolve({ undoToken: "receipt", milestone: null, refresh: reload.promise }),
  );
  const restore = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ restored: 1, skipped: 0 });
  const cleanup = mount(
    <Home feed={makeFeed([series("Moon")], "2026-01-01", null)} save={save} restore={restore} />,
  );
  try {
    const watch = page.getByRole("button", { name: /Mark Moon/ });
    await watch.click();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    const retry = page.getByRole("button", { name: "Retry undo" });
    await expect.element(retry).toBeEnabled();
    await expect.element(watch, { timeout: 500 }).toBeDisabled();
    await retry.click();
    expect(restore.mock.calls).toEqual([["receipt"], ["receipt"]]);
    reload.resolve(undefined);
    await expect.element(watch).toBeEnabled();
  } finally {
    cleanup();
  }
});

it.each(["before", "after"])(
  "recovers a rejected refresh %s Undo without replaying the mark",
  async (when) => {
    let reject!: () => void;
    const refresh = new Promise<undefined>((_, fail) => {
      reject = () => {
        fail(new Error("Chapter invalidation failed"));
      };
    });
    const save = vi.fn(() => Promise.resolve({ undoToken: "receipt", milestone: null, refresh }));
    const restore = vi.fn(() => Promise.resolve({ restored: 1, skipped: 0 }));
    const cleanup = mount(
      <Home feed={makeFeed([series("Moon")], "2026-01-01", null)} save={save} restore={restore} />,
    );
    try {
      const watch = page.getByRole("button", { name: /Mark Moon/ });
      await watch.click();
      const undo = page.getByRole("button", { name: "Undo", exact: true });
      await expect.element(undo).toBeEnabled();
      const reload = page.getByRole("button", { name: "Reload", exact: true });
      if (when === "before") {
        reject();
        await expect.element(reload, { timeout: 600 }).toBeEnabled();
        await expect.element(watch).toBeDisabled();
      }
      await undo.click();
      await expect.element(page.getByText("Watch history restored")).toBeVisible();
      if (when === "after") reject();
      await new Promise(requestAnimationFrame);
      await expect.element(watch).toBeEnabled();
      await expect.element(reload).not.toBeInTheDocument();
      expect(save).toHaveBeenCalledOnce();
      expect(restore).toHaveBeenCalledExactlyOnceWith("receipt");
    } finally {
      cleanup();
    }
  },
);

it("replaces a failed mark refresh even when Undo skips a newer edit", async () => {
  const reload = deferred<undefined>();
  const save = () =>
    Promise.resolve({
      undoToken: "receipt",
      milestone: null,
      refresh: Promise.reject(new Error("Offline")),
    });
  const restore = () => Promise.resolve({ restored: 0, skipped: 1, refresh: reload.promise });
  const cleanup = mount(
    <Home feed={makeFeed([series("Moon")], "2026-01-01", null)} save={save} restore={restore} />,
  );
  try {
    const watch = page.getByRole("button", { name: /Mark Moon/ });
    const retry = page.getByRole("button", { name: "Reload", exact: true });
    await watch.click();
    await expect.element(retry).toBeEnabled();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.element(page.getByText("Kept newer watch changes.")).toBeVisible();
    await expect.element(watch).toBeDisabled();
    reload.resolve(undefined);
    await expect.element(watch, { timeout: 700 }).toBeEnabled();
    await expect.element(retry).not.toBeInTheDocument();
  } finally {
    cleanup();
  }
});
