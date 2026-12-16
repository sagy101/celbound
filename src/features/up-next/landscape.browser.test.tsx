import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { makeFeed } from "./feed";
import { Home } from "./Home";
import { shows } from "./queue-fixture";
import "../../ui/tokens.css";

it.each([
  [568, 320, 1],
  [568, 320, 2],
  [640, 360, 2],
  [844, 390, 2],
] as const)(
  "keeps Watch and its episode above the tabs at %i × %i (queue size %i)",
  async (width, height, count) => {
    await page.viewport(width, height);
    const save = vi.fn().mockResolvedValue({ undoToken: "saved", milestone: null });
    const feed = makeFeed(shows.slice(0, count), "2026-01-01", null);
    const cleanup = mount(
      <Shell path="/" date="2026-01-01">
        <Home feed={feed} save={save} restore={vi.fn()} />
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const watch = page.getByRole("button", { name: /Mark Night Shift/ });
      const button = watch.element();
      const dock = page.getByRole("navigation").element().getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      expect(rect.height).toBe(56);
      expect(rect.bottom).toBeLessThan(dock.top);
      const name = page.getByRole("link", { name: "Night Shift" });
      for (const text of [
        name,
        page.getByText("EP08", { exact: true }),
        page.getByText("The Midnight Hour"),
        page.getByText("2 ready"),
      ])
        expect(text.element().getBoundingClientRect().bottom).toBeLessThan(dock.top);
      await watch.click();
      expect(save).toHaveBeenCalledExactlyOnceWith(8);
      await expect.element(page.getByRole("button", { name: "Undo" })).toBeVisible();
      expect(button.contains(document.elementFromPoint(rect.x + 28, rect.y + 28))).toBe(true);
      expect(window.scrollY).toBe(0);
    } finally {
      cleanup();
    }
  },
);

it("leaves Watch clear of the print and a long Undo receipt", async () => {
  await page.viewport(568, 320);
  const feed = makeFeed(shows, "2026-01-01", null);
  const first = feed.queue[0]?.current;
  if (!first) throw Error("Missing first episode");
  first.show = "The Last Overnight Train to the City Beyond the Endless Sea and Home Again";
  first.stillUrl = "/issue-cat.webp";
  const save = vi.fn().mockResolvedValue({ undoToken: "saved", milestone: null });
  const cleanup = mount(
    <Shell path="/" date="2026-01-01">
      <Home feed={feed} save={save} restore={vi.fn()} />
    </Shell>,
  );
  try {
    const watch = page.getByRole("button", { name: /Mark The Last Overnight/ }).element();
    if (!(watch instanceof HTMLButtonElement)) throw Error("Expected Watch");
    await document.fonts.ready;
    watch.click();
    const film = document.querySelector<HTMLElement>(".print-film");
    if (!film) throw Error("Expected outgoing print");
    film.style.pointerEvents = "auto";
    const rect = watch.getBoundingClientRect();
    expect
      .soft(watch.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.bottom - 4)))
      .toBe(true);
    film.style.pointerEvents = "none";
    const undo = page.getByRole("button", { name: "Undo" });
    await expect.element(undo).toBeVisible();
    const receipt = undo.element().closest(".undo-toast");
    if (!receipt) throw Error("Missing receipt");
    expect(receipt.getBoundingClientRect().right).toBeLessThan(watch.getBoundingClientRect().left);
  } finally {
    cleanup();
  }
});

it.each([
  [1, "Night Shift"],
  [2, "Night Shift"],
  [1, "Once Upon a Dream in April"],
  [2, "The Ember Library at the Edge of the World"],
] as const)(
  "identifies the Watch target before scrolling at 200% in landscape · %i shows · %s",
  async (count, title) => {
    await page.viewport(800, 360);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "200%";
    const feed = makeFeed(shows.slice(0, count), "2026-01-01", null);
    const current = feed.queue[0]?.current;
    if (!current) throw Error("Missing first episode");
    current.show = title;
    const cleanup = mount(
      <Shell path="/" date="2026-12-14">
        <Home feed={feed} save={vi.fn()} restore={vi.fn()} />
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const dock = page.getByRole("navigation").element().getBoundingClientRect();
      const episode = page.getByText("The Midnight Hour").element().getBoundingClientRect();
      const show = page.getByRole("link", { name: title }).element().getBoundingClientRect();
      expect(episode.top).toBeGreaterThanOrEqual(show.bottom);
      expect(episode.width).toBeGreaterThanOrEqual(show.width);
      for (const item of [
        page.getByRole("link", { name: title }),
        page.getByText("EP08", { exact: true }),
        page.getByRole("button", { name: "Mark " + title + " season 1 episode 8 watched" }),
      ]) {
        const rect = item.element().getBoundingClientRect();
        expect.soft(rect.top).toBeGreaterThanOrEqual(0);
        expect.soft(rect.bottom).toBeLessThan(dock.top);
      }
    } finally {
      cleanup();
      document.documentElement.style.fontSize = original;
    }
  },
);

it("keeps the air date and backlog above Undo in phone landscape", async () => {
  await page.viewport(800, 360);
  const feed = makeFeed(shows, "2026-01-01", null);
  const cleanup = mount(
    <Shell path="/" date="2026-01-01">
      <Home
        feed={feed}
        save={() => Promise.resolve({ undoToken: "saved", milestone: null })}
        restore={vi.fn()}
      />
    </Shell>,
  );
  try {
    await document.fonts.ready;
    await page.getByRole("button", { name: /Mark Night Shift/ }).click();
    const undo = page.getByRole("button", { name: "Undo" });
    await expect.element(undo).toBeVisible();
    const receipt = undo.element().closest(".undo-toast");
    if (!receipt) throw Error("Missing receipt");
    for (const text of [page.getByText(/Aired/).first(), page.getByText("2 ready")]) {
      expect(text.element().getBoundingClientRect().bottom).toBeLessThan(
        receipt.getBoundingClientRect().top,
      );
    }
  } finally {
    cleanup();
  }
});

it.each([
  [568, 320, 100],
  [640, 320, 100],
  [1000, 760, 100],
  [1000, 760, 200],
] as const)(
  "leaves episode details clear of Undo at %i × %i, %i percent text",
  async (width, height, scale) => {
    await page.viewport(width, height);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = String(scale) + "%";
    const feed = makeFeed(
      [
        ...shows,
        series("Signal Tower", { tmdbId: 10, episodes: [episode(13, { airDate: "2026-01-02" })] }),
      ],
      "2026-01-01",
      null,
    );
    const cleanup = mount(
      <Shell path="/" date="2026-01-01" openSettings={vi.fn()}>
        <Home
          feed={feed}
          save={() => Promise.resolve({ undoToken: "saved", milestone: null })}
          restore={vi.fn()}
        />
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const watch = page.getByRole("button", { name: /Mark Night Shift/ });
      await watch.click();
      const undo = page.getByRole("button", { name: "Undo" });
      await expect.element(undo).toBeEnabled();
      const receipt = undo.element().closest(".undo-toast")?.getBoundingClientRect();
      if (!receipt) throw Error("Missing receipt");
      const labels = [
        page.getByText("The Midnight Hour"),
        page.getByText(/Aired/).first(),
        page.getByText("2 ready"),
        page.getByText("S1 · 1 / 3 watched"),
      ];
      if (width === 1000 && scale === 100)
        labels.push(page.getByText("Chapter 13"), page.getByText("Fri 2 Jan"));
      for (const label of labels) {
        const rect = label.element().getBoundingClientRect();
        expect
          .soft(
            rect.bottom <= receipt.top || rect.left >= receipt.right || rect.right <= receipt.left,
            label.element().textContent,
          )
          .toBe(true);
      }
      await undo.click();
      await expect.element(watch).toBeEnabled();
    } finally {
      cleanup();
      document.documentElement.style.fontSize = original;
    }
  },
);
