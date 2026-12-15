import { expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { makeFeed } from "./feed";
import { Home } from "./Home";
import { Shell } from "../../ui/shell";
import "../../ui/tokens.css";

const feed = makeFeed(
  ["Summer Train", "Signal Lost", "Night Sky"].map((name, i) =>
    series(name, { tmdbId: i + 1, episodes: [episode(11 + i)] }),
  ),
  "2026-01-01",
  null,
);
const heading = page.getByRole("heading", { name: "Continue watching" });
const next = page.getByRole("button", { name: "Next show" });
const first = page.getByRole("button", { name: "Previous show" });
const plate = () => {
  const bar = heading.element().parentElement;
  if (!bar) throw Error("Missing heading");
  return bar;
};
const crop = () => getComputedStyle(plate(), "::after").backgroundPositionX;
const tint = () => getComputedStyle(plate(), "::after").backgroundColor;
const stock = (n: number) =>
  getComputedStyle(page.getByRole("article").nth(n).element()).backgroundColor;

it.each([390, 1440])(
  "prints the new lead's colour between stable controls at %i",
  async (width) => {
    await page.viewport(width, 844);
    const save = vi.fn();
    const cleanup = mount(<Home feed={feed} save={save} restore={vi.fn()} />);
    try {
      await document.fonts.ready;
      const label = heading.element().getBoundingClientRect();
      const pager = next.element().getBoundingClientRect();
      const sky = getComputedStyle(plate(), "::after");
      const start = crop();
      expect(tint()).toBe(stock(0));
      expect(parseFloat(sky.width)).toBeGreaterThan(30);
      expect(parseFloat(sky.width)).toBeLessThan(
        first.element().getBoundingClientRect().left - label.right,
      );
      const dim = Number(getComputedStyle(first.element()).opacity);
      const paused: Animation[] = [];
      plate().addEventListener(
        "transitionrun",
        () => {
          for (const animation of plate().getAnimations({ subtree: true })) {
            animation.pause();
            paused.push(animation);
          }
        },
        { once: true },
      );
      await next.click();
      await expect.element(page.getByText("2 / 3")).toBeVisible();
      await vi.waitFor(() => {
        expect(paused.length).toBeGreaterThan(0);
      });
      for (const animation of paused) {
        animation.currentTime = Number(animation.effect?.getComputedTiming().duration) / 2;
      }
      expect([stock(0), stock(1)]).not.toContain(tint());
      expect(crop()).not.toBe(start);
      expect(Number(getComputedStyle(first.element()).opacity)).toBeGreaterThan(dim);
      expect(Number(getComputedStyle(first.element()).opacity)).toBeLessThan(1);
      expect(next.element().getBoundingClientRect().toJSON()).toEqual(pager.toJSON());
      expect(heading.element().getBoundingClientRect().toJSON()).toEqual(label.toJSON());
      await first.click();
      await expect.element(page.getByText("1 / 3")).toBeVisible();
      await vi.waitFor(() => {
        expect(tint()).toBe(stock(0));
        expect(crop()).toBe(start);
        expect(plate().getAnimations({ subtree: true })).toHaveLength(0);
      });
      expect(save).not.toHaveBeenCalled();
    } finally {
      cleanup();
    }
  },
);

it("changes ink instantly in reduced motion and leaves the selected watch action ready", async () => {
  const browser = cdp();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  const save = vi.fn(() => new Promise<never>(() => undefined));
  const cleanup = mount(<Home feed={feed} save={save} restore={vi.fn()} />);
  try {
    const start = crop();
    next.element().focus();
    await userEvent.keyboard("{Enter}");
    const position = page.getByText("2 / 3");
    await expect.element(position).toBeVisible();
    const ring = getComputedStyle(next.element());
    const space =
      next.element().getBoundingClientRect().left -
      position.element().getBoundingClientRect().right;
    expect(parseFloat(ring.outlineWidth)).toBeGreaterThanOrEqual(2);
    expect(parseFloat(ring.outlineWidth) + parseFloat(ring.outlineOffset)).toBeLessThanOrEqual(
      space,
    );
    expect(tint()).toBe(stock(1));
    expect(crop()).toBe(start);
    expect(plate().getAnimations({ subtree: true })).toHaveLength(0);
    await page.getByRole("button", { name: /Mark Signal Lost/ }).click();
    expect(save.mock.calls).toEqual([[12]]);
  } finally {
    cleanup();
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it("leaves the narrow phone margin clear when a print would collapse to a sliver", async () => {
  await page.viewport(320, 640);
  const cleanup = mount(<Home feed={feed} save={vi.fn()} restore={vi.fn()} />);
  try {
    await document.fonts.ready;
    expect(getComputedStyle(plate(), "::after").content).toBe("none");
    await next.click();
    await expect.element(page.getByText("2 / 3")).toBeVisible();
    expect(next.element().getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  } finally {
    cleanup();
  }
});

it("keeps the sky above the wrapped pager focus ring at double type", async () => {
  await page.viewport(360, 800);
  const style = document.documentElement.style;
  const initial = style.fontSize;
  style.fontSize = "200%";
  const cleanup = mount(
    <Shell path="/" date="2026-01-01">
      <Home feed={feed} save={vi.fn()} restore={vi.fn()} />
    </Shell>,
  );
  try {
    await document.fonts.ready;
    next.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("2 / 3")).toBeVisible();
    const title = heading.element().getBoundingClientRect();
    const sky = getComputedStyle(plate(), "::after");
    const arrow = next.element().getBoundingClientRect();
    const ring = getComputedStyle(next.element());
    const focusTop = arrow.top - parseFloat(ring.outlineWidth) - parseFloat(ring.outlineOffset);
    // The heading and the illustration share the first line's vertical centre.
    const skyBottom = title.top + (title.height + parseFloat(sky.height)) / 2;
    expect(skyBottom).toBeLessThan(focusTop);
  } finally {
    cleanup();
    style.fontSize = initial;
  }
});
