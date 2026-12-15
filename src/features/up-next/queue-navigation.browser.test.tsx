import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { makeFeed } from "./feed";
import { Home } from "./Home";
import { shows } from "./queue-fixture";
import "../../ui/tokens.css";

function weeklyQueue(saveHold?: Promise<void>, title = "Night Shift") {
  const feed = makeFeed(
    [
      ...shows.map((show) => (show.name === "Night Shift" ? { ...show, name: title } : show)),
      series("Room of Stars", { tmdbId: 9, episodes: [episode(17)] }),
      series("Moonrise", { tmdbId: 10, episodes: [episode(19, { airDate: "2026-01-02" })] }),
    ],
    "2026-01-01",
    null,
  );
  return mount(
    <Shell path="/" date="2026-01-01">
      <Home
        feed={feed}
        save={async () => {
          if (saveHold) await saveHold;
          return { undoToken: "saved", milestone: null };
        }}
        restore={vi.fn()}
      />
    </Shell>,
  );
}

it.each([100, 150])(
  "keeps the weekly heading and last episode in view after tabbing past three shows at %i%% text",
  async (text) => {
    await page.viewport(568, 320);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = String(text) + "%";
    const cleanup = weeklyQueue();
    try {
      await document.fonts.ready;
      await page.getByRole("button", { name: /Mark Night Shift/ }).click();
      const receipt = page.getByRole("button", { name: "Undo" }).element().closest(".undo-toast");
      if (!receipt) throw Error("Missing receipt");
      page.getByRole("link", { name: "Room of Stars" }).element().focus();
      for (const name of ["Airing next 7 days", "Moonrise"]) {
        await userEvent.tab();
        const link = page.getByRole("link", { name }).element();
        expect(document.activeElement).toBe(link);
        const rect = (link.closest("article") ?? link).getBoundingClientRect();
        expect.soft(rect.top).toBeGreaterThanOrEqual(0);
        expect.soft(rect.bottom).toBeLessThanOrEqual(receipt.getBoundingClientRect().top);
      }
    } finally {
      cleanup();
      document.documentElement.style.fontSize = original;
    }
  },
);

it.each([
  "Night Shift",
  "Night Shift and the Last Overnight Train to the City Beyond the Endless Sea and Home Again",
])("keeps the last episode clear when Saving grows into Undo after Tab · %s", async (title) => {
  await page.viewport(568, 320);
  let confirm!: () => void;
  const saveHold = new Promise<void>((resolve) => {
    confirm = resolve;
  });
  const cleanup = weeklyQueue(saveHold, title);
  try {
    await document.fonts.ready;
    await page.getByRole("button", { name: /Mark Night Shift/ }).click();
    page.getByRole("link", { name: "Room of Stars" }).element().focus();
    await userEvent.tab();
    await userEvent.tab();
    const last = page.getByRole("link", { name: "Moonrise" });
    await expect.element(last).toHaveFocus();
    await expect.element(page.getByText("Saving " + title + "…")).toBeVisible();
    confirm();
    const undo = page.getByRole("button", { name: "Undo" });
    await expect.element(undo).toBeVisible();
    await expect.element(last).toHaveFocus();
    const receipt = undo.element().closest(".undo-toast");
    const row = last.element().closest("article");
    if (!receipt || !row) throw Error("Missing receipt or episode");
    const rect = row.getBoundingClientRect();
    expect(rect.top).toBeGreaterThanOrEqual(0);
    expect(rect.bottom).toBeLessThanOrEqual(receipt.getBoundingClientRect().top);
  } finally {
    cleanup();
  }
});

it.each([
  [309, 686, 200],
  [360, 800, 200],
  [320, 568, 200],
  [360, 800, 100],
  [568, 320, 200],
])(
  "keeps both pager buttons reachable at %i × %i with text at %i percent",
  async (width, height, text) => {
    await page.viewport(width, height);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = String(text) + "%";
    const cleanup = mount(
      <Shell path="/" date="2026-01-01">
        <Home feed={makeFeed(shows, "2026-01-01", null)} save={vi.fn()} restore={vi.fn()} />
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const next = page.getByRole("button", { name: "Next show" });
      const previous = page.getByRole("button", { name: "Previous show" });
      const dock = page.getByRole("navigation").element().getBoundingClientRect().top;
      for (const button of [previous, next]) {
        const target = button.element();
        const box = target.getBoundingClientRect();
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
        for (const x of [box.left + 2, box.right - 2])
          expect(target.contains(document.elementFromPoint(x, box.top + box.height / 2))).toBe(
            true,
          );
      }
      const watch = page
        .getByRole("button", { name: /Mark Night Shift/ })
        .element()
        .getBoundingClientRect();
      expect([watch.width, watch.height]).toEqual([56, 56]);
      expect(watch.bottom).toBeLessThanOrEqual(dock);
      await next.click();
      await expect.element(page.getByText("2 / 2")).toBeVisible();
      await previous.click();
      await expect.element(page.getByText("1 / 2")).toBeVisible();
    } finally {
      cleanup();
      document.documentElement.style.fontSize = original;
    }
  },
);

it("keeps repeated taps on the same pager arrow when the index gains or loses a digit", async () => {
  await page.viewport(416, 780);
  const original = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "150%";
  const shows = Array.from({ length: 12 }, (_, i) =>
    series("Radio " + String(i + 1), {
      tmdbId: i + 1,
      episodes: [episode(i + 1, { tmdbId: 101 + i })],
    }),
  );
  const cleanup = mount(
    <Shell path="/" date="2026-01-01">
      <Home feed={makeFeed(shows, "2026-01-01", null)} save={vi.fn()} restore={vi.fn()} />
    </Shell>,
  );
  try {
    await document.fonts.ready;
    const track = document.querySelector(".episode-rail");
    const ninth = track?.children[8];
    if (!track || !(ninth instanceof HTMLElement)) throw Error("Missing queue");
    track.scrollTo({ left: ninth.offsetLeft, behavior: "instant" });
    await expect.element(page.getByText("9 / 12")).toBeVisible();
    for (const name of ["Next show", "Previous show"]) {
      const arrow = page.getByRole("button", { name });
      const start = arrow.element().getBoundingClientRect();
      for (const n of name === "Next show" ? [10, 11] : [10, 9]) {
        const target = document.elementFromPoint(start.left + 22, start.top + 22);
        expect(arrow.element().contains(target)).toBe(true);
        await arrow.click();
        await expect.element(page.getByText(String(n) + " / 12")).toBeVisible();
        expect(arrow.element().getBoundingClientRect().toJSON()).toEqual(start.toJSON());
      }
    }
  } finally {
    cleanup();
    document.documentElement.style.fontSize = original;
  }
});
