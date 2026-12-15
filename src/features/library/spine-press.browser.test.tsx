import { useState } from "react";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { mount, series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";

for (const action of ["Watch", "Unwatch"]) {
  it.each([
    ["touch", "advance"],
    ["Space", "advance"],
    ["touch", "correction"],
    ["Space", "correction"],
  ] as const)(action + " cancels a held %s press after episode %s", async (input, update) => {
    const show = series("Midnight Reader", { tmdbId: 17 });
    const facts = showFacts(show, "2026-12-14");
    const save = vi.fn(() => Promise.resolve({ undoToken: null, milestone: null }));
    const restore = () => Promise.resolve({ restored: 0, skipped: 0 });
    let refresh!: () => void;
    function Reader() {
      const [revision, set] = useState(1);
      const n = update === "advance" ? revision : 1;
      const version = { addedAt: "2025", changedAt: String(revision) };
      refresh = () => {
        set(2);
      };
      const spine = {
        watch: { id: 101 + n, season: 1, episode: n + 1, version },
        unwatch: { id: 100 + n, season: 1, episode: n, version },
      };
      return <Library shows={[{ show, facts, spine }]} actions={{ save, restore }} />;
    }
    const cleanup = mount(<Reader />);
    try {
      await page.getByRole("button", { name: "Spines" }).click();
      const watched = action === "Watch";
      const previous = watched ? 2 : 1;
      const episode = update === "advance" ? previous + 1 : previous;
      const target = (n: number) =>
        page.getByRole("button", {
          name: action + " S01E0" + String(n) + " · Midnight Reader",
          exact: true,
        });
      const button = target(previous).element();
      const finger = { bubbles: true, isPrimary: true, pointerType: "touch", pointerId: 5 };
      if (input === "Space") {
        button.focus();
        await userEvent.keyboard("{Space>}");
      } else button.dispatchEvent(new PointerEvent("pointerdown", finger));
      flushSync(refresh);
      const next = target(episode);
      if (input === "Space") {
        await userEvent.keyboard("{/Space}");
        await expect.element(next).toHaveFocus();
      } else next.element().dispatchEvent(new PointerEvent("click", { ...finger, detail: 1 }));
      expect(save).not.toHaveBeenCalled();
      if (input === "Space") await userEvent.keyboard(" ");
      else await next.click();
      expect(save).toHaveBeenCalledExactlyOnceWith({
        showId: 17,
        episodeId: 100 + episode,
        watched,
        expected: { addedAt: "2025", changedAt: "2", season: 1, episode },
      });
    } finally {
      cleanup();
    }
  });
}
