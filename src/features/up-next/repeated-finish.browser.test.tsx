import { useState } from "react";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { WatchFeedback } from "../show/components/watch-feedback";
import { makeFeed } from "./feed";
import { Home } from "./Home";
import "../../ui/tokens.css";

const names = [
  "The Last Overnight Train to the City Beyond the Endless Sea and Home Again",
  "The Ember Library at the Edge of the World",
  "The Tea House at the End of the Universe",
  "Basil",
] as const;

function Reader({ marathon = false }: { marathon?: boolean }) {
  const [seen, change] = useState<number[]>([]);
  const feed = makeFeed(
    names.map((name, i) =>
      series(name, {
        tmdbId: i + 10,
        episodes: [
          episode(10 * i + 1, { watched: true }),
          episode(10 * i + 2, { watched: seen.includes(10 * i + 2) }),
        ],
      }),
    ),
    "2026-12-14",
    null,
  );
  const lead = feed.queue[0]?.current;
  if (marathon && lead) {
    lead.watched = 1087;
    lead.total = 1090;
    lead.episode = 1088;
    lead.show = "“Night Train”";
  }
  return (
    <Shell path="/" date="2026-12-14">
      <WatchFeedback>
        <Home
          feed={feed}
          save={(id) => {
            change((list) => [...list, id]);
            return Promise.resolve({
              undoToken: String(id),
              milestone: id === 2 ? "completed" : "caught-up",
            });
          }}
          restore={(token) => {
            change((list) => list.filter((id) => id !== Number(token)));
            return Promise.resolve({ restored: 1, skipped: 0 });
          }}
        />
      </WatchFeedback>
    </Shell>
  );
}

it.each([
  [800, 360, "pointer"],
  [800, 360, "keyboard"],
  [360, 800, "pointer"],
  [390, 844, "pointer"],
] as const)("restores both titles clear of two receipts at %i × %i by %s", async (w, h, method) => {
  await page.viewport(w, h);
  const original = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  const cleanup = mount(<Reader />);
  try {
    await document.fonts.ready;
    const watch = (i: 0 | 1) =>
      page.getByRole("button", { name: "Mark " + names[i], exact: false });
    async function activate(target: ReturnType<typeof watch>) {
      if (method === "pointer") await target.click();
      else {
        target.element().focus();
        await userEvent.keyboard("{Enter}");
      }
    }
    await activate(watch(0));
    await expect.element(page.getByText("Series completed")).toBeVisible();
    await activate(watch(1));
    await expect.element(page.getByText("Caught up")).toBeVisible();
    for (const index of [1, 0] as const) {
      await activate(page.getByRole("button", { name: "Undo", exact: true }).nth(index));
      const tick = watch(index);
      await expect.element(tick).toBeEnabled();
      const title = page.getByRole("link", { name: names[index] }).element();
      for (const target of [tick.element(), title]) {
        const rect = target.getBoundingClientRect();
        for (const y of [rect.top + 2, rect.bottom - 2]) {
          expect
            .soft(
              target.contains(document.elementFromPoint(rect.x + rect.width / 2, y)),
              target.textContent,
            )
            .toBe(true);
        }
      }
    }
  } finally {
    cleanup();
    document.documentElement.style.fontSize = original;
  }
});

it.each([
  [800, 360, false],
  [360, 800, false],
  [360, 800, true],
  [915, 412, true],
] as const)(
  "keeps the fallback print clear of the Watch control and season progress at %i × %i · marathon %s",
  async (w, h, marathon) => {
    await page.viewport(w, h);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "200%";
    const cleanup = mount(<Reader marathon={marathon} />);
    try {
      await document.fonts.ready;
      const card = page.getByRole("article").first().element();
      const print = card.querySelector(".missing-art > span");
      if (!print) throw Error("Missing print");
      const title = print.getBoundingClientRect();
      for (const selector of [".tick", ".fraction", ".numeral"]) {
        const layer = card.querySelector(selector);
        if (!layer) throw Error("Missing episode details");
        const box = layer.getBoundingClientRect();
        expect
          .soft(
            title.bottom <= box.top ||
              title.top >= box.bottom ||
              title.right <= box.left ||
              title.left >= box.right,
            selector,
          )
          .toBe(true);
      }
      expect(title.height).toBeGreaterThan(24);
    } finally {
      cleanup();
      document.documentElement.style.fontSize = original;
    }
  },
);
