import { useState } from "react";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { makeFeed } from "./feed";
import { Home } from "./Home";
import "../../ui/tokens.css";

function ReadingWeek({ finale, tallCard }: { finale: string; tallCard?: boolean }) {
  const [watched, setWatched] = useState<number[]>([]);
  const last = tallCard
    ? "Late Mail and the Unknown Train Stop in a Mountain Range Near Nightfall With the Last Parcel From the Overnight Express"
    : "Late Mail";
  const shows = [finale, "Blue Pier", "Winter Train", "Evening Star", last].map((name, i) =>
    series(name, {
      tmdbId: i + 7,
      episodes: [
        episode(i * 10 + 1, { watched: true }),
        episode(i * 10 + 2, { watched: watched.includes(i * 10 + 2) }),
        ...(i ? [episode(i * 10 + 3), episode(i * 10 + 4, { airDate: "2026-12-15" })] : []),
      ],
    }),
  );
  return (
    <Shell path="/" date="2026-12-14">
      <Home
        feed={makeFeed(shows, "2026-12-14", null)}
        save={(id) => {
          setWatched((seen) => [...seen, id]);
          return Promise.resolve({
            undoToken: String(id),
            milestone: id === 2 ? "completed" : null,
          });
        }}
        restore={vi.fn()}
      />
    </Shell>
  );
}

async function tabPastTwoReceipts() {
  await document.fonts.ready;
  await page.getByRole("button", { name: /Mark Aster Line/ }).click();
  await expect.element(page.getByText("Series completed")).toBeVisible();
  await page.getByRole("button", { name: /Mark Blue Pier/ }).click();
  await expect.element(page.getByRole("button", { name: "Undo" }).nth(1)).toBeVisible();
  const week = page.getByRole("link", { name: "Airing next 7 days" });
  week.element().focus();
  await userEvent.tab();
  return week;
}

it.each([
  "Aster Line",
  "Aster Line and the Last Train",
  "Aster Line and the Last Overnight Train Home",
])(
  "keeps the entire weekly title readable when tabbing past two receipts after %s",
  async (finale) => {
    await page.viewport(1000, 620);
    const cleanup = mount(<ReadingWeek finale={finale} />);
    try {
      await tabPastTwoReceipts();
      const title = page.getByRole("link", { name: "Blue Pier" }).last();
      await expect.element(title).toHaveFocus();
      const el = title.element();
      const box = el.getBoundingClientRect();
      for (const x of [box.left + 1, box.right - 1]) {
        expect(el.contains(document.elementFromPoint(x, box.bottom - 1))).toBe(true);
      }
    } finally {
      cleanup();
    }
  },
);

it.each([
  [360, 800],
  [800, 360],
])(
  "reserves space for receipts on a distant episode as it receives focus at %i × %i",
  async (width, height) => {
    await page.viewport(width, height);
    const shows = Array.from({ length: 12 }, (_, i) =>
      series("Station " + String(i), { tmdbId: i + 1, episodes: [episode(i + 1)] }),
    );
    const cleanup = mount(
      <Shell path="/" date="2026-12-14">
        <Home
          feed={makeFeed(shows, "2026-12-14", null)}
          save={() => Promise.resolve({ undoToken: "saved", milestone: null })}
          restore={vi.fn()}
        />
      </Shell>,
    );
    try {
      const button = (i: number) =>
        page.getByRole("button", { name: new RegExp("^Mark Station " + String(i) + " season") });
      const close = button(1).element();
      const far = button(11).element();
      const space = (element: Element) =>
        parseFloat(getComputedStyle(element).scrollMarginBlockEnd);
      const initial = space(far);
      await button(0).click();
      await expect.element(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
      await expect.poll(() => space(close)).toBeGreaterThan(initial);
      expect(space(far)).toBe(initial);
      far.focus({ preventScroll: true });
      expect(space(far)).toBe(space(close));
    } finally {
      cleanup();
    }
  },
);

async function rotate(width: number, height: number) {
  await page.viewport(width, height);
  // Inspect the painted result after the rail has measured the resized cards.
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
}

it.each([
  [100, "heading", "short"],
  [100, "title", "short"],
  [200, "heading", "short"],
  [200, "title", "short"],
  [200, "heading", "tall"],
  [200, "title", "tall"],
] as const)(
  "keeps weekly focus through rotation at %i percent text on the %s with a %s offscreen card",
  async (percent, target, offscreen) => {
    await page.viewport(360, 800);
    const root = document.documentElement.style;
    const original = root.fontSize;
    root.fontSize = String(percent) + "%";
    const cleanup = mount(
      <ReadingWeek
        finale="Aster Line and the Last Overnight Train Home"
        tallCard={offscreen === "tall"}
      />,
    );
    try {
      const week = await tabPastTwoReceipts();
      const title = page.getByRole("link", { name: "Blue Pier" }).last();
      const stack = page
        .getByRole("button", { name: "Undo" })
        .nth(1)
        .element()
        .closest(".undo-toast");
      if (!stack) throw Error("Missing receipt stack");
      if (target === "heading") await userEvent.tab({ shift: true });
      const link = target === "heading" ? week : title;
      const visible = () => {
        const el = link.element();
        const box = el.getBoundingClientRect();
        return (
          stack.isConnected &&
          el === document.activeElement &&
          box.top >= 0 &&
          box.bottom <= stack.getBoundingClientRect().top &&
          [box.top + 1, box.bottom - 1].every((y) =>
            el.contains(document.elementFromPoint(box.left + box.width / 2, y)),
          )
        );
      };
      await expect.poll(visible, { timeout: 800 }).toBe(true);
      await rotate(800, 360);
      await expect.poll(visible, { timeout: 800 }).toBe(true);
      await rotate(360, 800);
      await expect.poll(visible, { timeout: 800 }).toBe(true);
    } finally {
      cleanup();
      root.fontSize = original;
    }
  },
);

it("leaves the reader at the top after they scroll away from a weekly title and rotate", async () => {
  await page.viewport(360, 800);
  const cleanup = mount(<ReadingWeek finale="Aster Line" />);
  try {
    await document.fonts.ready;
    page.getByRole("link", { name: "Airing next 7 days" }).element().focus();
    await userEvent.tab();
    const title = page.getByRole("link", { name: "Blue Pier" }).last();
    await expect.element(title).toHaveFocus();
    document.dispatchEvent(new WheelEvent("wheel", { deltaY: -800 }));
    window.scrollTo({ top: 0, behavior: "instant" });
    await rotate(800, 360);
    await expect.element(title).toHaveFocus();
    expect(window.scrollY).toBe(0);
  } finally {
    cleanup();
  }
});

it("keeps the final Undo focus outline inside the receipt stack after rotation at double text", async () => {
  await page.viewport(360, 800);
  const style = document.documentElement.style;
  const original = style.fontSize;
  style.fontSize = "200%";
  const cleanup = mount(<ReadingWeek finale="Aster Line and the Last Overnight Train Home" />);
  try {
    await tabPastTwoReceipts();
    page.getByRole("link", { name: "Late Mail" }).last().element().focus();
    await userEvent.tab();
    await userEvent.tab();
    const undo = page.getByRole("button", { name: "Undo" }).last();
    await expect.element(undo).toHaveFocus();
    const button = undo.element();
    const stack = button.closest(".undo-toast");
    if (!stack) throw Error("Missing receipt stack");
    // Tab can interrupt the smooth scroll to the second receipt at its first frame.
    stack.scrollTop = 0;
    await rotate(800, 360);
    await expect.element(undo).toHaveFocus();
    expect(button.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      stack.getBoundingClientRect().bottom,
    );
    await rotate(360, 800);
    await expect.element(undo).toHaveFocus();
    // A viewport resize can reset the receipt stack to its first line.
    stack.scrollTop = 0;
    const box = button.getBoundingClientRect();
    const bounds = stack.getBoundingClientRect();
    const ring = getComputedStyle(button);
    const width = parseFloat(ring.outlineWidth);
    expect(width).toBeGreaterThan(0);
    const edge = width + parseFloat(ring.outlineOffset);
    expect(box.top - edge).toBeGreaterThanOrEqual(bounds.top);
    expect(box.bottom + edge).toBeLessThanOrEqual(bounds.bottom);
  } finally {
    cleanup();
    style.fontSize = original;
  }
});
