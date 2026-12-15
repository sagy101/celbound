import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { flushSync } from "react-dom";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { UpcomingRow, ContinueWatching, UndoToast, type ReadyEpisode } from "./episodes";
import "./tokens.css";

function queue(shows: string[]): ReadyEpisode[] {
  return shows.map((show, index) => ({
    id: show,
    show,
    title: "A new chapter",
    season: 1,
    episode: index + 1,
    stock: index % 2 === 0 ? "pink" : "cyan",
    stillUrl: null,
    airDate: null,
    watched: 0,
    total: 12,
    ready: 1,
  }));
}

it("pages from the show the browser restored before hydration", async () => {
  await page.viewport(360, 800);
  const episodes = queue(Array.from({ length: 12 }, (_, i) => "Volume " + String(i + 1)));
  const view = <ContinueWatching episodes={episodes} onWatch={() => undefined} />;
  const host = document.createElement("div");
  host.innerHTML = renderToString(view);
  document.body.append(host);
  const rail = host.querySelector(".episode-rail");
  const ninth = rail?.children.item(8);
  if (!(rail instanceof HTMLElement && ninth instanceof HTMLElement))
    throw new Error("Missing ninth show");
  // Deliver the browser's restoration scroll before React can observe it.
  const restored = new Promise<Event>((resolve) => {
    rail.addEventListener("scroll", resolve, { once: true });
  });
  rail.scrollLeft = ninth.offsetLeft;
  await restored;
  const root = hydrateRoot(host, view);
  try {
    await expect
      .element(page.getByText("9 / 12", { exact: true }), { timeout: 1500 })
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Previous show" })).toBeEnabled();
    await page.getByRole("button", { name: "Next show" }).click();
    await expect.element(page.getByText("10 / 12", { exact: true })).toBeVisible();
    const tenth = ninth.nextElementSibling;
    expect(tenth?.getBoundingClientRect().left).toBe(rail.getBoundingClientRect().left);
  } finally {
    root.unmount();
    host.remove();
  }
});

it.each([390, 1440])(
  "pages all four shows and reverses the watched action at %i px",
  async (width) => {
    await page.viewport(width, 844);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const episodes = queue(["One", "Two", "Three", "Four"]);
    let marked = "";
    flushSync(() => {
      root.render(
        <>
          <ContinueWatching
            episodes={episodes}
            onWatch={(id) => {
              marked = id;
            }}
          />
          <UndoToast
            message="Episode watched"
            onUndo={() => {
              marked = "";
            }}
          />
        </>,
      );
    });
    try {
      const stockInk = () =>
        getComputedStyle(
          page.getByRole("region", { name: "Continue watching" }).element(),
          "::before",
        ).backgroundImage;
      const startingInk = stockInk();
      for (const position of [2, 3, 4]) {
        await page.getByRole("button", { name: "Next show" }).click();
        await expect
          .element(page.getByText(String(position) + " / 4", { exact: true }))
          .toBeVisible();
        if (position % 2 === 0) expect(stockInk()).not.toEqual(startingInk);
        else expect(stockInk()).toEqual(startingInk);
      }
      for (const position of [3, 2, 1]) {
        await page.getByRole("button", { name: "Previous show" }).click();
        await expect
          .element(page.getByText(String(position) + " / 4", { exact: true }))
          .toBeVisible();
      }
      await page.getByRole("button", { name: "Next show" }).click();
      await page.getByRole("button", { name: "Mark Two season 1 episode 2 watched" }).click();
      expect(marked).toBe("Two");
      await page.getByRole("button", { name: "Undo" }).click();
      expect(marked).toBe("");
    } finally {
      root.unmount();
      host.remove();
    }
  },
);

it("keeps a short episode compact next to an unusually long title", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const card = {
    id: "first",
    show: "Morning",
    title: "Sunrise",
    season: 1,
    episode: 2,
    stock: "cyan",
    stillUrl: null,
    airDate: null,
    watched: 1,
    total: 20,
    ready: 2,
  } satisfies ReadyEpisode;
  try {
    flushSync(() => {
      root.render(
        <ContinueWatching
          episodes={[card, { ...card, id: "second", title: "A long final chapter ".repeat(9) }]}
          onWatch={() => undefined}
        />,
      );
    });
    const [first, second] = Array.from(host.querySelectorAll(".stock-card"));
    expect(first?.clientHeight).toBeLessThan(second?.clientHeight ?? 0);
  } finally {
    root.unmount();
    host.remove();
  }
});

it.each([320, 390])(
  "leaves space for a long title alongside its air date at %ipx",
  async (width) => {
    await page.viewport(width, 844);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      flushSync(() => {
        root.render(
          <div className="issue-section">
            <UpcomingRow
              episode={{
                id: "42",
                show: "The long-awaited first train to the summer station",
                title: "A traveller",
                stock: "pink",
                stillUrl: null,
                airDate: "Wed 16 Dec",
                season: 1,
                episode: 11,
              }}
            />
          </div>,
        );
      });
      await document.fonts.ready;
      const heading = host.querySelector("h3")?.getBoundingClientRect();
      const day = page.getByText("Wed 16 Dec").element().getBoundingClientRect();
      expect(heading?.width).toBeGreaterThanOrEqual(width * 0.5);
      expect(day.height).toBeLessThan(34);
      expect(host.scrollWidth).toBeLessThanOrEqual(width);
    } finally {
      root.unmount();
      host.remove();
    }
  },
);

it("reveals the episode art on keyboard focus while keeping the watch button above the print", async () => {
  await page.viewport(390, 844);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => {
      root.render(
        <ContinueWatching
          episodes={[
            {
              id: "1",
              show: "At the station",
              showHref: "/show/42",
              title: "The platform",
              season: 1,
              episode: 2,
              stock: "pink",
              stillUrl: "/issue-cat.webp",
              airDate: null,
              watched: 1,
              total: 3,
              ready: 2,
            },
          ]}
          onWatch={() => undefined}
        />,
      );
    });
    const art = host.querySelector(".card-art");
    if (!art) throw Error("Missing panel");
    const density = () => Number(getComputedStyle(art, "::after").opacity);
    expect(density()).toBeLessThan(0.5);
    expect(density()).toBeGreaterThan(0);
    page
      .getByRole("button", { name: /Mark At/ })
      .element()
      .focus();
    await userEvent.keyboard("{Tab}");
    await expect.element(page.getByRole("link", { name: "At the station" })).toHaveFocus();
    await expect.poll(density).toBe(0);
    const tick = page.getByRole("button", { name: /Mark At/ }).element();
    const bounds = tick.getBoundingClientRect();
    expect(tick.contains(document.elementFromPoint(bounds.left + 12, bounds.top + 12))).toBe(true);
  } finally {
    root.unmount();
    host.remove();
  }
});

it.each(["stay", "held Enter", "next card", "page down", "touch"])(
  "keeps Enter on the intended episode after a delayed save · %s",
  async (move) => {
    await page.viewport(360, 800);
    const host = document.createElement("div");
    host.style.minHeight = "200vh";
    document.body.append(host);
    const root = createRoot(host);
    const watched: string[] = [];
    const episodes = queue(["Blue Pier", "Star Train", "Rain"]);
    function render(pending: boolean) {
      flushSync(() => {
        root.render(
          <ContinueWatching
            episodes={episodes}
            pendingIds={pending ? ["Blue Pier"] : []}
            onWatch={(id) => watched.push(id)}
          />,
        );
      });
    }
    try {
      render(false);
      const watch = page.getByRole("button", { name: /Mark Blue Pier/ });
      watch.element().focus();
      await userEvent.keyboard("{Enter}");
      expect(watched).toEqual(["Blue Pier"]);
      render(true);
      await expect.element(watch).toBeDisabled();
      await expect.element(watch).not.toHaveFocus();
      const rail = host.querySelector(".episode-rail");
      if (!rail) throw Error("Missing queue");
      if (move === "held Enter")
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true }),
        );
      if (move === "next card") rail.scrollTo({ left: rail.scrollWidth, behavior: "instant" });
      if (move === "page down") window.scrollTo({ top: 700, behavior: "instant" });
      if (move === "touch")
        rail.dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }),
        );
      if (move === "next card")
        await expect.poll(() => watch.element().getBoundingClientRect().right).toBeLessThan(0);
      if (move === "page down")
        await expect.poll(() => watch.element().getBoundingClientRect().bottom).toBeLessThan(0);
      render(false);
      await userEvent.keyboard("{Enter}");
      expect(watched).toEqual(
        move === "stay" || move === "held Enter" ? ["Blue Pier", "Blue Pier"] : ["Blue Pier"],
      );
    } finally {
      root.unmount();
      host.remove();
      window.scrollTo(0, 0);
    }
  },
);
