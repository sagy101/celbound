import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { Calendar } from "./Calendar";
import "../../ui/tokens.css";

const button = (name: string) => page.getByRole("button", { name, exact: true });
const bookmark = button("Back to calendar controls");
const today = "2026-04-08";
const date = "2026-04-10";
let cleanup: () => void;
afterEach(async () => {
  cleanup();
  document.documentElement.style.fontSize = "";
  await cdp().send("Emulation.setEmulatedMedia", { features: [] });
});

it.each([
  [360, "100%", "Week", "no-preference"],
  [360, "200%", "Month", "reduce"],
  [1280, "100%", "Month", "no-preference"],
  [1280, "200%", "Week", "reduce"],
] as const)(
  "returns to %i px controls at %s without changing %s or the date · %s",
  async (width, size, view, motion) => {
    await page.viewport(width, 800);
    await cdp().send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: motion }],
    });
    document.documentElement.style.fontSize = size;
    const load = vi.fn(() => Promise.resolve([]));
    const episodes = Array.from({ length: 24 }, (_, i) => episode(i + 1, { airDate: date }));
    cleanup = mount(
      <Shell path="/calendar" date={today}>
        <Calendar today={today} shows={[series("Night train", { episodes })]} load={load} />
        <div className="undo-toast">
          <button type="button">Undo</button>
        </div>
      </Shell>,
    );
    await document.fonts.ready;
    const active = button(view);
    if (view === "Month") await active.click();
    const dates = page.getByRole("group", { name: "Air dates" });
    const choice =
      view === "Month"
        ? dates.getByRole("link", { name: /10 April/ })
        : dates.getByRole("button", { name: /Fri 10/ });
    await expect.element(bookmark).not.toBeInTheDocument();
    await choice.click();
    const stamp = () => document.querySelector(".calendar-pager time")?.getAttribute("datetime");
    await expect.poll(stamp).toBe(date);
    const row = page.getByRole("link", { name: /Night train/ }).nth(8);
    function scrollDown() {
      row.element().scrollIntoView({ block: "start" });
    }
    scrollDown();
    await expect.element(bookmark, { timeout: 900 }).toBeVisible();
    const tab = bookmark.element();
    await Promise.all(tab.getAnimations().map((motion) => motion.finished));
    const box = tab.getBoundingClientRect();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)).toBe(tab);
    for (const item of [
      row.element(),
      button("Undo").element(),
      page.getByRole("navigation").element(),
    ]) {
      const other = item.getBoundingClientRect();
      expect(
        box.bottom <= other.top ||
          box.top >= other.bottom ||
          box.right <= other.left ||
          box.left >= other.right,
      ).toBe(true);
    }
    if (motion === "reduce") expect(tab.getAnimations()).toHaveLength(0);
    window.scrollBy(0, dates.element().getBoundingClientRect().bottom - 20);
    await expect.element(bookmark).not.toBeInTheDocument();
    scrollDown();
    await expect.element(bookmark).toBeVisible();
    if (view === "Week") {
      bookmark.element().focus();
      await userEvent.keyboard("{Enter}");
    } else await bookmark.click();
    await expect.element(bookmark).not.toBeInTheDocument();
    await expect.element(active).toHaveFocus();
    await expect.element(active).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => active.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
    expect(active.element().getBoundingClientRect().top).toBeLessThan(100);
    expect(stamp()).toBe(date);
    expect(load).not.toHaveBeenCalled();
  },
);

it.each(["200%", "300%"])(
  "recovers when one jump skips the entire date strip at %s",
  async (size) => {
    await page.viewport(360, 320);
    document.documentElement.style.fontSize = size;
    const episodes = Array.from({ length: 12 }, (_, i) => episode(i + 1, { airDate: date }));
    cleanup = mount(
      <Shell path="/calendar" date={today}>
        <Calendar
          today={today}
          shows={[series("Landing", { episodes })]}
          load={() => Promise.resolve([])}
        />
      </Shell>,
    );
    await document.fonts.ready;
    const dates = page.getByRole("group", { name: "Air dates" });
    expect(dates.element().getBoundingClientRect().top).toBeGreaterThan(innerHeight);
    await expect.element(bookmark).not.toBeInTheDocument();
    await new Promise<number>((done) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(done);
      });
    });
    window.scrollTo(0, document.body.scrollHeight);
    await expect.element(bookmark, { timeout: 800 }).toBeVisible();
    await bookmark.click();
    await expect.element(button("Week")).toHaveFocus();
    await expect.element(bookmark, { timeout: 800 }).not.toBeInTheDocument();
  },
);
