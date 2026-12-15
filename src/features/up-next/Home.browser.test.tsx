import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { mount, series, episode } from "../show/components/catalog-fixture";
import { makeFeed } from "./feed";
import type { EpisodeReceipt } from "../show/tracking";
import { Home } from "./Home";
import "../../ui/tokens.css";

const feed = makeFeed(
  [series("The Last Train", { episodes: [episode(1, { watched: true }), episode(2), episode(3)] })],
  "2026-01-01",
  null,
);
it("advances while awaiting a save, then restores on failure with a retry", async () => {
  const save = vi.fn<(id: number) => Promise<EpisodeReceipt>>();
  const restore = vi
    .fn<(token: string) => Promise<{ restored: number; skipped: number }>>()
    .mockResolvedValue({ restored: 0, skipped: 1 });
  let rejectSave!: (error: Error) => void;
  const waiting = new Promise<EpisodeReceipt>((_, reject) => {
    rejectSave = reject;
  });
  save
    .mockReturnValueOnce(waiting)
    .mockResolvedValue({ undoToken: "receipt-for-2", milestone: null });
  const cleanup = mount(<Home feed={feed} save={save} restore={restore} />);
  try {
    await page.getByRole("button", { name: /Mark .* episode 2 watched/ }).click();
    await expect.element(page.getByText("Chapter 3")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /Mark .* episode 3 watched/ }))
      .toBeDisabled();
    rejectSave(new Error("offline"));
    await expect.element(page.getByText("Chapter 2")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /Mark .* episode 2 watched/ }), { timeout: 750 })
      .toHaveFocus();
    await page.getByRole("button", { name: "Retry" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    expect(save.mock.calls).toEqual([[2], [2]]);
    expect(restore).toHaveBeenCalledWith("receipt-for-2");
    await expect.element(page.getByRole("status")).toHaveTextContent("Kept newer watch changes.");
  } finally {
    cleanup();
  }
});

it("does not offer an inverse when another tab already marked the card", async () => {
  const cleanup = mount(
    <Home
      feed={feed}
      save={() => Promise.resolve({ undoToken: null, milestone: null })}
      restore={() => Promise.resolve({ restored: 0, skipped: 0 })}
    />,
  );
  try {
    await page.getByRole("button", { name: /Mark .* episode 2 watched/ }).click();
    await expect.element(page.getByRole("status")).toHaveTextContent("Already marked watched.");
    expect(page.getByRole("button", { name: "Undo", exact: true }).all()).toHaveLength(0);
  } finally {
    cleanup();
  }
});
it.each([
  [{ restored: 1, skipped: 0 }, "Watch history restored"],
  [{ restored: 0, skipped: 0 }, "This undo is no longer available."],
  [{ restored: 2, skipped: 1 }, "Restored watch history and kept newer changes."],
] satisfies [{ restored: number; skipped: number }, string][])(
  "reports the server's undo outcome after retrying a lost connection",
  async (result, message) => {
    const restore = vi
      .fn<(token: string) => Promise<typeof result>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(result);
    const cleanup = mount(
      <Home
        feed={feed}
        save={() => Promise.resolve({ undoToken: "server-token", milestone: null })}
        restore={restore}
      />,
    );
    try {
      await page.getByRole("button", { name: /Mark .* episode 2 watched/ }).click();
      await page.getByRole("button", { name: "Undo" }).click();
      const retry = page.getByRole("button", { name: "Retry undo", exact: true });
      await expect.element(retry, { timeout: 1000 }).toBeVisible();
      await retry.click();
      await expect.element(page.getByRole("status")).toHaveTextContent(message);
      expect(restore.mock.calls).toEqual([["server-token"], ["server-token"]]);
    } finally {
      cleanup();
    }
  },
);
it("fills the phone with a sole next episode and distinguishes season progress from backlog", async () => {
  await page.viewport(390, 844);
  const cleanup = mount(<Home feed={feed} save={vi.fn()} restore={vi.fn()} />);
  try {
    expect(page.getByRole("button", { name: "Next show" }).all()).toHaveLength(0);
    const card = page.getByRole("article").element().getBoundingClientRect();
    expect(Math.abs(card.left - (390 - card.right))).toBeLessThan(2);
    expect(page.getByRole("article").element().textContent).toContain("S1 · 1 / 3 watched");
    expect(page.getByRole("article").element().textContent).toContain("2 ready");
  } finally {
    cleanup();
  }
});

it.each([
  ["completed", "Series completed"],
  ["caught-up", "Caught up"],
] as const)("shows the saved %s outcome only until Undo", async (milestone, message) => {
  const restore = vi.fn().mockResolvedValue({ restored: 1, skipped: 0 });
  const cleanup = mount(
    <Home
      feed={feed}
      save={() => Promise.resolve({ undoToken: "undo-2", milestone })}
      restore={restore}
    />,
  );
  try {
    await page.getByRole("button", { name: /Mark .* episode 2 watched/ }).click();
    const notice = page.getByRole("status");
    await expect
      .element(notice, { timeout: 600 })
      .toHaveTextContent(message + " The Last Train marked watched · S01E02");
    await page.getByRole("button", { name: "Undo" }).click();
    expect(restore).toHaveBeenCalledWith("undo-2");
    await expect.element(notice).toHaveTextContent("Watch history restored");
  } finally {
    cleanup();
  }
});

it("offers Reload instead of resending a Watch rejected by an earlier server", async () => {
  await page.viewport(360, 800);
  document.documentElement.style.fontSize = "200%";
  const title = "The Last Train to the City Beyond the Last Station on the Night Line";
  const longFeed = makeFeed(
    [series(title, { episodes: [episode(1, { watched: true }), episode(2)] })],
    "2026-01-01",
    null,
  );
  const validation = JSON.stringify([{ code: "unrecognized_keys", keys: ["expected"], path: [] }]);
  const save = vi.fn().mockRejectedValue(new Error(validation));
  const cleanup = mount(<Home feed={longFeed} save={save} restore={vi.fn()} />);
  try {
    await page.getByRole("button", { name: /Mark .* episode 2 watched/ }).click();
    await expect.element(page.getByRole("alert"), { timeout: 1200 }).toBeVisible();
    expect(page.getByRole("alert").element().textContent).toBe(
      "Watch not saved. Reload and mark again. · " + title,
    );
    expect(page.getByRole("button", { name: "Retry" }).all()).toHaveLength(0);
    await expect.element(page.getByRole("button", { name: "Reload" })).toBeEnabled();
    await expect
      .element(page.getByRole("button", { name: /Mark .* episode 2 watched/ }))
      .toBeEnabled();
    for (const name of ["Reload", "Dismiss"]) {
      const button = page.getByRole("button", { name }).element();
      const box = button.getBoundingClientRect();
      expect(
        button.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 4)),
        name,
      ).toBe(true);
    }
    await page.getByRole("button", { name: "Dismiss" }).click();
    expect(save).toHaveBeenCalledTimes(1);
  } finally {
    document.documentElement.style.removeProperty("font-size");
    cleanup();
  }
});

it.each(["caught-up", "completed", null] as const)(
  "identifies the episode behind Undo and only names its next release on a confirmed catch-up (%s)",
  async (milestone) => {
    const night = series("Night Shift", {
      episodes: [
        episode(41, { seasonNumber: 2, episodeNumber: 8 }),
        episode(42, { seasonNumber: 2, episodeNumber: 9, airDate: "2026-12-17" }),
      ],
    });
    const other = series("Sunrise", {
      tmdbId: 9,
      episodes: [episode(87, { airDate: "2026-12-16" })],
    });
    const feed = makeFeed([night, other], "2026-12-15", null);
    const restore = vi.fn().mockResolvedValue({ restored: 1, skipped: 0 });
    const cleanup = mount(
      <Home
        feed={feed}
        save={() => Promise.resolve({ undoToken: "night-41", milestone })}
        restore={restore}
      />,
    );
    try {
      await page.getByRole("button", { name: /Mark Night Shift/ }).click();
      const undo = page.getByRole("button", { name: "Undo" });
      await expect.element(undo).toBeEnabled();
      const receipt = page.getByRole("status");
      expect(receipt.element().textContent).toContain("Night Shift");
      expect(receipt.element().textContent).toContain("S02E08");
      expect(receipt.element().textContent).not.toContain("Wed 16 Dec");
      if (milestone === "caught-up")
        expect(receipt.element().textContent).toContain("Next Thu 17 Dec");
      else expect(receipt.element().textContent).not.toContain("Next");
      await undo.click();
      expect(restore.mock.calls).toEqual([["night-41"]]);
      await expect.element(receipt).toHaveTextContent("Watch history restored");
    } finally {
      cleanup();
    }
  },
);
