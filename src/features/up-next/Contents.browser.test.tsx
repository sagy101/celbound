import { useState } from "react";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { episode, mount, series } from "../show/components/catalog-fixture";
import type { LibraryShow } from "../show/types";
import { makeFeed } from "./feed";
import { WatchFeedback } from "../show/components/watch-feedback";
import { Home } from "./Home";
import "../../ui/tokens.css";

function edition(month = "12", episodes = [episode(1), episode(2)], neighbors: LibraryShow[] = []) {
  return makeFeed(
    [
      series("Summer Train", { episodes }),
      ...neighbors,
      ...["Skyline", "Night Reel", "First Light", "After Hours"].map((name, index) =>
        series(name, {
          tmdbId: 10 + index,
          status: "paused",
          episodes: [episode(3 + index, { airDate: `2026-${month}-14` })],
        }),
      ),
      series("Return to Umi", {
        tmdbId: 17,
        episodes: [episode(7, { airDate: `2026-${month}-15` })],
      }),
    ],
    `2026-${month}-14`,
    `2026-${month}-13`,
  );
}

const heading = page.getByRole("heading", { name: /^New since your last visit/ });
const toggle = heading.getByRole("button");
const nextWeek = page.getByRole("link", { name: "Airing next 7 days" });
const tick = page.getByRole("button", { name: /Mark Summer Train/ });

it.each([
  [320, 844, "12"],
  [360, 800, "12"],
  [360, 800, "09"],
  [390, 844, "12"],
  [768, 900, "12"],
  [1000, 760, "12"],
  [1440, 844, "12"],
] as const)(
  "brings both sets of releases into the first screen at %i × %i in month %s and unfolds in place",
  async (width, height, month) => {
    await page.viewport(width, height);
    const save = vi.fn();
    const feed = edition(month);
    const current = feed.queue[0]?.current;
    if (!current) throw Error("Missing ready episode");
    current.title = "The Midnight Hour";
    const cleanup = mount(
      <Shell path="/" date={`2026-${month}-14`}>
        <Home feed={feed} save={save} restore={vi.fn()} />
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const start = tick.element().getBoundingClientRect();
      const first = page.getByRole("link", { name: "Skyline" }).element().getBoundingClientRect();
      const upcoming = page
        .getByRole("link", { name: "Return to Umi" })
        .element()
        .getBoundingClientRect();
      const limit =
        width < 1024
          ? page.getByRole("navigation").element().getBoundingClientRect().top
          : innerHeight;
      expect.soft(upcoming.bottom).toBeLessThan(limit);
      expect
        .soft(
          page
            .getByText(month === "09" ? "Tue 15 Sept" : "Tue 15 Dec")
            .element()
            .getBoundingClientRect().bottom,
        )
        .toBeLessThan(limit);
      if (width >= 768) expect.soft(first.left).toBeGreaterThan(start.right);
      else expect(first.top).toBeGreaterThan(start.bottom);
      expect(start.width).toBeGreaterThanOrEqual(56);
      await expect
        .element(nextWeek, { timeout: 600 })
        .toHaveAttribute("href", "/calendar?airing=next");
      await expect.element(toggle, { timeout: 600 }).toHaveAttribute("aria-expanded", "false");
      expect(toggle.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      await expect
        .element(toggle, { timeout: 600 })
        .toHaveAccessibleName("New since your last visit 3 more");
      await expect.element(page.getByRole("link", { name: "After Hours" })).not.toBeInTheDocument();
      toggle.element().focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(toggle, { timeout: 600 }).toHaveAttribute("aria-expanded", "true");
      await expect.element(toggle, { timeout: 600 }).toHaveFocus();
      const visible = page
        .getByRole("heading", { level: 3 })
        .all()
        .map((h) => h.element().textContent);
      expect(visible).toEqual([
        "Summer Train",
        "Skyline",
        "Night Reel",
        "First Light",
        "After Hours",
        "Return to Umi",
      ]);
      expect(tick.element().getBoundingClientRect().toJSON()).toEqual(start.toJSON());
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      await toggle.click();
      await expect.element(toggle, { timeout: 600 }).toHaveAttribute("aria-expanded", "false");
      expect(save).not.toHaveBeenCalled();
    } finally {
      cleanup();
    }
  },
);

it("keeps the full New list when there is no competing week and removes a pending arrival only", async () => {
  await page.viewport(390, 844);
  const feed = edition();
  const current = feed.queue[0]?.current;
  if (!current) throw Error("Missing ready episode");
  feed.upcoming = [];
  feed.arrivals.unshift(current);
  const cleanup = mount(
    <Home feed={feed} save={() => new Promise(() => undefined)} restore={vi.fn()} />,
  );
  try {
    expect(toggle.all()).toHaveLength(0);
    expect(nextWeek.all()).toHaveLength(0);
    expect(page.getByRole("link", { name: "Summer Train" }).all()).toHaveLength(2);
    await tick.click();
    await expect.element(page.getByRole("link", { name: "After Hours" })).toBeVisible();
    expect(page.getByRole("link", { name: "Summer Train" }).all()).toHaveLength(1);
    await expect.element(page.getByText("Chapter 2")).toBeVisible();
  } finally {
    cleanup();
  }
});

it("returns the date below its still while the only new arrival is being marked", async () => {
  await page.viewport(360, 800);
  const feed = edition(
    "09",
    [episode(1), episode(2)],
    [series("Maple Express", { tmdbId: 8, episodes: [episode(8)] })],
  );
  const current = feed.queue[0]?.current;
  const airing = feed.upcoming[0];
  if (!current || !airing) throw Error("Missing episodes");
  feed.arrivals = [current];
  airing.stillUrl =
    'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"/>';
  const cleanup = mount(
    <Shell path="/" date="2026-09-14">
      <Home feed={feed} save={() => new Promise(() => undefined)} restore={vi.fn()} />
    </Shell>,
  );
  try {
    await document.fonts.ready;
    const date = page.getByText("Tue 15 Sept").element();
    const still = page.getByAltText("").element();
    expect(date.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      still.getBoundingClientRect().top,
    );
    await tick.click();
    await expect.element(heading).not.toBeInTheDocument();
    expect(date.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      still.getBoundingClientRect().bottom,
    );
  } finally {
    cleanup();
  }
});

it.each([320, 1100])(
  "keeps episode numbers apart from dates at double text size and %i px",
  async (width) => {
    await page.viewport(width, 844);
    const feed = edition();
    const next = feed.upcoming[0];
    if (!next) throw Error("Missing future episode");
    next.episode = 1234;
    next.show = "The Sound of a Summer Parade on the Other Side of Town";
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "200%";
    const cleanup = mount(
      <Shell path="/" date="2026-12-14">
        <Home feed={feed} save={vi.fn()} restore={vi.fn()} />
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const number = page.getByText("EP1234", { exact: true }).element().getBoundingClientRect();
      const date = page.getByText("Tue 15 Dec").element().getBoundingClientRect();
      expect(
        number.right <= date.left ||
          date.right <= number.left ||
          number.bottom <= date.top ||
          date.bottom <= number.top,
      ).toBe(true);
      expect(number.right).toBeLessThan(width);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    } finally {
      document.documentElement.style.fontSize = original;
      cleanup();
    }
  },
);

it.each([320, 390, 1440])(
  "keeps every disclosed link clear of the navigation while tabbing at %i",
  async (width) => {
    await page.viewport(width, 844);
    const cleanup = mount(
      <Shell path="/" date="2026-12-14">
        <Home feed={edition()} save={vi.fn()} restore={vi.fn()} />
      </Shell>,
    );
    try {
      await document.fonts.ready;
      toggle.element().focus();
      await userEvent.keyboard(" ");
      await expect.element(toggle).toHaveFocus();
      for (const name of [
        "Skyline",
        "Night Reel",
        "First Light",
        "After Hours",
        "Airing next 7 days",
        "Return to Umi",
      ]) {
        await userEvent.tab();
        const link = page.getByRole("link", { name }).element();
        expect(document.activeElement).toBe(link);
        const rect = link.getBoundingClientRect();
        const row = link.closest("article")?.getBoundingClientRect() ?? rect;
        if (width < 1024)
          expect
            .soft(row.bottom, name)
            .toBeLessThanOrEqual(
              page.getByRole("navigation").element().getBoundingClientRect().top,
            );
        expect
          .soft(
            link.contains(
              document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
            ),
            name,
          )
          .toBe(true);
      }
    } finally {
      cleanup();
    }
  },
);

it.each([
  [1, "1 episode"],
  [3, "3 episodes"],
] as const)(
  "prints the %i scheduled releases on the calendar link even when arrivals unfold",
  async (count, summary) => {
    await page.viewport(320, 844);
    const feed = edition();
    const first = feed.upcoming[0];
    if (!first) throw new Error("Expected a scheduled episode");
    feed.upcoming = Array.from({ length: count }, (_, index) => ({
      ...first,
      id: String(100 + index),
      episode: index + 1,
    }));
    const cleanup = mount(<Home feed={feed} save={vi.fn()} restore={vi.fn()} />);
    try {
      await document.fonts.ready;
      await expect
        .element(nextWeek, { timeout: 400 })
        .toHaveAccessibleDescription(`Open Calendar at the next airing · ${summary}`);
      await expect.element(nextWeek.getByText(summary)).toBeVisible();
      const box = nextWeek.element().getBoundingClientRect();
      expect(box.right).toBeLessThanOrEqual(320);
      expect(box.height).toBe(44);
      const panel = getComputedStyle(nextWeek.element(), "::after");
      if (panel.display !== "none") expect(parseFloat(panel.width)).toBeGreaterThan(24);
      await toggle.click();
      await expect.element(nextWeek).toHaveAccessibleName("Airing next 7 days");
      await expect.element(nextWeek.getByText(summary)).toBeVisible();
    } finally {
      cleanup();
    }
  },
);

it.each([320, 390, 1100])(
  "puts a whole air date alongside its art and gives long titles the full line at double text size and %i px",
  async (width) => {
    await page.viewport(width, 844);
    const feed = edition();
    const first = feed.upcoming[0];
    if (!first) throw new Error("Expected a scheduled episode");
    first.title = "Before We Say Farewell to the City Where Our Story Began";
    first.episode = 1041;
    first.stillUrl =
      "data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20width=%27160%27%20height=%2790%27/%3E";
    first.show =
      "From the Morning I Woke Up in an Airship Until the Day We Said Farewell at the Summer Festival";
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "200%";
    const cleanup = mount(
      <Shell path="/" date="2026-12-14">
        <Home feed={feed} save={vi.fn()} restore={vi.fn()} />
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const link = page.getByRole("link", { name: first.show }).element();
      const row = link.closest("article");
      if (!row) throw new Error("Missing release");
      const title = link.getBoundingClientRect();
      const bounds = row.getBoundingClientRect();
      const date = page.getByText("Tue 15 Dec").element().getBoundingClientRect();
      expect.soft(date.bottom).toBeLessThanOrEqual(title.top);
      expect.soft(title.width).toBeGreaterThan(bounds.width * 0.9);
      expect.soft(date.width).toBeGreaterThan(120);
      const art = row.querySelector("img")?.getBoundingClientRect();
      if (!art) throw new Error("Missing episode art");
      expect(art.width / art.height).toBeCloseTo(16 / 9, 1);
      expect(art.right).toBeLessThanOrEqual(date.left);
      expect(art.bottom).toBeLessThanOrEqual(title.top);
      nextWeek.element().focus();
      await userEvent.tab();
      expect(document.activeElement).toBe(link);
      const bottom =
        width < 1024
          ? page.getByRole("navigation").element().getBoundingClientRect().top
          : innerHeight;
      expect(row.getBoundingClientRect().bottom).toBeLessThanOrEqual(bottom);

      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    } finally {
      document.documentElement.style.fontSize = original;
      cleanup();
    }
  },
);

it("turns the disclosure arrow both ways without delaying access to the links", async () => {
  const cleanup = mount(<Home feed={edition()} save={vi.fn()} restore={vi.fn()} />);
  try {
    const button = toggle.element();
    const frames: string[] = [];
    button.addEventListener("transitionrun", (event) => {
      if (event.target instanceof SVGElement)
        frames.push(button.getAttribute("aria-expanded") ?? "");
    });
    const link = page.getByRole("link", { name: "Night Reel" });
    await toggle.click();
    await expect.element(link).toBeVisible();
    await vi.waitFor(() => {
      expect(frames).toEqual(["true"]);
    });
    await toggle.click();
    await expect.element(link).not.toBeInTheDocument();
    await vi.waitFor(() => {
      expect(frames).toEqual(["true", "false"]);
    });
  } finally {
    cleanup();
  }
});

it.each([
  [320, 680],
  [1000, 760],
])(
  "keeps the final release above a wrapped Undo receipt at double text size and %i px",
  async (width, height) => {
    await page.viewport(width, height);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "200%";
    const cleanup = mount(
      <Shell path="/" date="2026-12-14">
        <WatchFeedback>
          <Home
            feed={edition()}
            save={() => Promise.resolve({ undoToken: "saved", milestone: "caught-up" })}
            restore={vi.fn()}
          />
        </WatchFeedback>
      </Shell>,
    );
    try {
      await document.fonts.ready;
      await tick.click();
      await expect.element(page.getByRole("button", { name: "Undo" })).toBeVisible();
      nextWeek.element().focus();
      await userEvent.keyboard("{Tab}");
      const last = page.getByRole("link", { name: "Return to Umi" });
      await expect.element(last).toHaveFocus();
      const receipt = document.querySelector(".undo-toast");
      if (!receipt) throw Error("Missing Undo receipt");
      expect(last.element().getBoundingClientRect().bottom).toBeLessThan(
        receipt.getBoundingClientRect().top,
      );
    } finally {
      document.documentElement.style.fontSize = original;
      cleanup();
    }
  },
);

it("pairs the next airings in reading order when both fit and stacks them at double text size", async () => {
  await page.viewport(1440, 900);
  const feed = edition();
  feed.queue = [];
  feed.arrivals = [];
  const first = feed.upcoming[0];
  if (!first) throw Error("Missing future episode");
  feed.upcoming.push({ ...first, id: "42", show: "The Heron", airDate: "Wed 16 Dec" });
  const original = document.documentElement.style.fontSize;
  const cleanup = mount(
    <Shell path="/" date="2026-12-14">
      <Home feed={feed} save={vi.fn()} restore={vi.fn()} />
    </Shell>,
  );
  try {
    await document.fonts.ready;
    const early = page.getByRole("link", { name: first.show }).element();
    const late = page.getByRole("link", { name: "The Heron" }).element();
    const date = page.getByText("Tue 15 Dec").element();
    const secondDate = page.getByText("Wed 16 Dec").element();
    expect(date.getBoundingClientRect().top).toBe(secondDate.getBoundingClientRect().top);
    expect(date.getBoundingClientRect().right).toBeLessThan(late.getBoundingClientRect().left);
    nextWeek.element().focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(early);
    await userEvent.tab();
    expect(document.activeElement).toBe(late);
    document.documentElement.style.fontSize = "200%";
    expect(late.getBoundingClientRect().top).toBeGreaterThan(date.getBoundingClientRect().bottom);
    expect(document.activeElement).toBe(late);
  } finally {
    document.documentElement.style.fontSize = original;
    cleanup();
  }
});

it("keeps both edges of a panoramic still visible in the weekly print", async () => {
  await page.viewport(1440, 900);
  const feed = edition();
  feed.arrivals = [];
  const first = feed.upcoming[0];
  if (!first) throw Error("Missing future episode");
  // The black left edge vanishes when the 8:3 print is cropped to fill a 16:9 panel.
  first.stillUrl =
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="240"><rect width="640" height="240"/><rect fill="white" x="80" width="560" height="240"/></svg>',
    );
  const cleanup = mount(<Home feed={feed} save={vi.fn()} restore={vi.fn()} />);
  try {
    const image = page.getByAltText("");
    const shot = new Image();
    shot.src = "data:image/png;base64," + (await image.screenshot({ save: false }));
    await shot.decode();
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) throw Error("Missing test canvas");
    ctx.drawImage(shot, 0, 0, 100, 100);
    const red = (x: number) => ctx.getImageData(x, 50, 1, 1).data[0] ?? 0;
    expect(red(50)).toBeGreaterThan(80);
    expect(red(2)).toBeLessThan(50);
    expect(red(98)).toBeGreaterThan(80);
  } finally {
    cleanup();
  }
});

function AdvancingIssue({ neighbors }: { neighbors?: LibraryShow[] }) {
  const [watched, setWatched] = useState(false);
  return (
    <Shell path="/" date="2026-12-14" openSettings={vi.fn()}>
      <WatchFeedback>
        <Home
          feed={edition(
            "12",
            [episode(1, { watched }), episode(2, { name: "The Midnight Hour" })],
            neighbors,
          )}
          save={() => {
            setWatched(true);
            return Promise.resolve({ undoToken: "saved", milestone: null });
          }}
          restore={() => {
            setWatched(false);
            return Promise.resolve({ restored: 1, skipped: 0 });
          }}
        />
      </WatchFeedback>
    </Shell>
  );
}

it("shows the first weekly date beside a tall queue and rolls the episode title on Watch", async () => {
  await page.viewport(360, 800);
  const neighbors = [
    series("Maple Express", {
      tmdbId: 8,
      episodes: [episode(8, { name: "When the Last Train Crosses the Northern Hills" })],
    }),
    series("The Night Port", { tmdbId: 9, episodes: [episode(9)] }),
  ];
  const cleanup = mount(<AdvancingIssue neighbors={neighbors} />);
  try {
    await document.fonts.ready;
    const dock = page.getByRole("complementary").element().getBoundingClientRect().top;
    for (const label of [
      page.getByText("Tue 15 Dec"),
      page.getByRole("link", { name: "Return to Umi" }),
    ]) {
      expect.soft(label.element().getBoundingClientRect().bottom).toBeLessThan(dock);
    }

    await tick.click();
    await expect.element(page.getByRole("button", { name: "Undo" })).toBeEnabled();
    const title = page.getByText("The Midnight Hour").element();
    const rolls = document.getAnimations().filter((animation) => animation.id === "watch-roll");
    for (const roll of rolls) {
      roll.pause();
      roll.currentTime = 0;
    }
    const start = title.getBoundingClientRect().top;
    for (const roll of rolls) roll.finish();
    expect(title.getBoundingClientRect().top).toBeLessThan(start);
  } finally {
    cleanup();
  }
});

it.each([
  [500, 310, 100],
  [667, 413, 100],
  [800, 496, 100],
  [1000, 620, 200],
  [1023, 768, 200],
  [1024, 620, 200],
  [1024, 721, 200],
  [1024, 768, 200],
  [1024, 801, 200],
  [1025, 620, 200],
  [1025, 768, 200],
  [1152, 620, 200],
  [1248, 721, 200],
  [1280, 620, 200],
  [1280, 721, 200],
  [1280, 768, 200],
])(
  "keeps the next episode and weekly link above Undo at %i × %i with %i percent text",
  async (width, height, scale) => {
    await page.viewport(width, height);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = String(scale) + "%";
    const cleanup = mount(<AdvancingIssue />);
    try {
      await document.fonts.ready;
      const start = tick.element().getBoundingClientRect();
      await tick.click();
      const undo = page.getByRole("button", { name: "Undo" });
      await expect.element(undo).toBeEnabled();
      const title = page.getByText("The Midnight Hour");
      await expect.element(title).toBeVisible();
      await vi.waitFor(() => {
        expect(document.querySelector(".print-film")).toBeNull();
      });
      const receipt = undo.element().closest(".undo-toast");
      if (!receipt) throw Error("Missing receipt");
      const weekly = page.getByRole("link", { name: "Return to Umi" });
      const ceiling = receipt.getBoundingClientRect().top;
      for (const label of [
        title,
        page.getByText(/Aired/).first(),
        page.getByText("S1 · 1 / 2 watched"),
      ]) {
        const el = label.element();
        expect.soft(el.getBoundingClientRect().bottom, el.textContent).toBeLessThan(ceiling);
      }
      expect(tick.element().getBoundingClientRect().toJSON()).toEqual(start.toJSON());
      function expectReachable(el: Element) {
        const r = el.getBoundingClientRect();
        expect
          .soft(
            el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
            el.textContent,
          )
          .toBe(true);
      }
      expectReachable(tick.element());
      expectReachable(undo.element());
      if (width >= 1024) {
        const rail = page.getByRole("navigation", { name: "Primary" });
        const calendar = rail.getByRole("link", { name: "Calendar" }).element();
        expectReachable(calendar);
        const tab = calendar.getBoundingClientRect();
        if (tab.bottom > ceiling) {
          expect.soft(receipt.getBoundingClientRect().left).toBeGreaterThanOrEqual(tab.right);
        }
      }
      if (width < 768) {
        nextWeek.element().focus();
        await userEvent.tab();
        await expect.element(weekly).toHaveFocus();
      }
      for (const label of [page.getByText("Tue 15 Dec"), weekly, page.getByText("Chapter 7")]) {
        const el = label.element();
        expect.soft(el.getBoundingClientRect().bottom, el.textContent).toBeLessThan(ceiling);
      }
      expectReachable(weekly.element());
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      await undo.click();
      await expect.element(page.getByText("Chapter 1")).toBeVisible();
    } finally {
      cleanup();
      document.documentElement.style.fontSize = original;
    }
  },
);
