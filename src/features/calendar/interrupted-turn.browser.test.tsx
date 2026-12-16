import { flushSync } from "react-dom";
import { afterEach, expect, it } from "vitest";
import { cdp, page } from "vitest/browser";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { Calendar } from "./Calendar";
import "../../ui/tokens.css";

let cleanup: () => void;
afterEach(async () => {
  cleanup();
  await cdp().send("Emulation.setEmulatedMedia", { features: [] });
});

function press(name: string) {
  const control = page.getByRole("button", { name, exact: true }).element();
  if (!(control instanceof HTMLButtonElement)) throw Error("Missing calendar control");
  control.focus();
  flushSync(() => {
    control.click();
  });
}

async function open() {
  await page.viewport(390, 844);
  cleanup = mount(
    <Calendar
      today="2026-04-15"
      shows={[
        series("Night Train", {
          episodes: [
            episode(1, { airDate: "2026-03-15" }),
            episode(2, { airDate: "2026-04-15" }),
            episode(3, { airDate: "2026-04-22" }),
          ],
        }),
      ]}
      load={() => Promise.resolve([])}
    />,
  );
  await document.fonts.ready;
  const fold = page.getByRole("group", { name: "Air dates" }).element();
  const height = () => fold.getBoundingClientRect().height;
  const animations = () => fold.getAnimations({ subtree: true });
  function hold() {
    for (const motion of animations()) {
      motion.pause();
      motion.currentTime = 50;
    }
    return height();
  }
  function finish() {
    for (const motion of animations()) motion.finish();
    return height();
  }
  return { fold, height, hold, finish };
}

it("continues opening while paging into a six-row month and reversing before it settles", async () => {
  const { fold, height, hold, finish } = await open();
  const week = height();
  press("Month");
  const opening = hold();
  expect(opening).toBeGreaterThan(week);
  const grid = fold.querySelector(".calendar-index");
  if (!grid) throw Error("Missing printed dates");
  const crease = getComputedStyle(grid).clipPath;
  const top = grid.getBoundingClientRect().top;
  expect(crease).not.toBe("none");
  press("Previous month");
  expect(height()).toBeCloseTo(opening, 1);
  expect(getComputedStyle(grid).clipPath).toBe(crease);
  expect(grid.getBoundingClientRect().top).toBeCloseTo(top, 1);
  expect(parseFloat(getComputedStyle(fold).translate)).toBeLessThan(0);
  const midway = hold();
  expect(midway).toBeGreaterThan(opening);
  press("Next month");
  expect(height()).toBeCloseTo(midway, 1);
  expect(parseFloat(getComputedStyle(fold).translate)).toBeGreaterThan(0);
  const april = finish();
  expect(april).toBeGreaterThan(opening);
  press("Previous month");
  expect(finish()).toBeGreaterThan(april);
  await expect.element(page.getByRole("heading", { name: "March 2026" })).toBeVisible();
});

it("continues closing through Next week and Back to today", async () => {
  const { fold, height, hold, finish } = await open();
  const week = height();
  press("Month");
  const month = finish();
  press("Week");
  const closing = hold();
  expect(closing).toBeLessThan(month);
  expect(closing).toBeGreaterThan(week);
  press("Next week");
  expect(height()).toBeCloseTo(closing, 1);
  expect(parseFloat(getComputedStyle(fold).translate)).toBeGreaterThan(0);
  const midway = hold();
  expect(midway).toBeLessThan(closing);
  await expect.element(page.getByRole("button", { name: "Back to today" })).toBeVisible();
  press("Back to today");
  expect(height()).toBeCloseTo(midway, 1);
  expect(parseFloat(getComputedStyle(fold).translate)).toBeLessThan(0);
  expect(finish()).toBeCloseTo(week, 1);
  expect(document.querySelector(".calendar-pager time")?.textContent).toBe("Today");
});

it("keeps rapid date and scale changes static with reduced motion", async () => {
  const { fold } = await open();
  await cdp().send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  for (const label of ["Month", "Previous month", "Next month", "Week", "Next week"]) {
    press(label);
    expect(fold.getAnimations({ subtree: true })).toHaveLength(0);
  }
  expect(document.querySelector(".calendar-pager time")?.getAttribute("datetime")).toBe(
    "2026-04-22",
  );
});

it("retains a single turn per illustrated panel as a reader reverses an opening month", async () => {
  const { fold, hold } = await open();
  press("Month");
  hold();
  const panels = fold.querySelectorAll(".calendar-strip i");
  expect(panels).toHaveLength(7);
  for (const panel of panels) expect(panel.getAnimations()).toHaveLength(1);
  for (const direction of ["Previous month", "Next month"]) {
    press(direction);
    for (const panel of panels) expect(panel.getAnimations()).toHaveLength(1);
    hold();
  }
});

it("settles an active fold immediately when reduced motion is enabled", async () => {
  const { fold, height, hold } = await open();
  press("Month");
  hold();
  press("Previous month");
  const midway = hold();
  const host = fold.closest(".calendar-page");
  if (!host) throw Error("Missing calendar");
  const independent = host.animate([{ opacity: 0.9 }, { opacity: 1 }], 5000);
  const motions = () =>
    host.getAnimations({ subtree: true }).filter((motion) => motion !== independent);
  for (const motion of motions()) motion.pause();
  expect(motions().length).toBeGreaterThan(0);
  await cdp().send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  await expect.poll(() => motions().length, { timeout: 750 }).toBe(0);
  expect(independent.playState).toBe("running");
  independent.cancel();
  expect(height()).toBeGreaterThan(midway);
  press("Next month");
  expect(motions()).toHaveLength(0);
  await expect.element(page.getByRole("heading", { name: "April 2026" })).toBeVisible();
});

it("keeps the selected date visible through opening, reversal and reopening", async () => {
  const { fold, hold, finish } = await open();
  function dateCenter() {
    const date = fold.querySelector(
      ".calendar-strip [data-chosen=true] strong, .calendar-cell[data-chosen=true] a",
    );
    const link = date?.closest("a, button");
    if (!date || !link) throw Error("No selected date");
    const box = date.getBoundingClientRect();
    const center = box.top + box.height / 2;
    expect(link.contains(document.elementFromPoint(box.left + box.width / 2, center))).toBe(true);
    return center;
  }
  for (const direction of ["Month", "Week", "Month"]) {
    const before = dateCenter();
    press(direction);
    expect(dateCenter()).toBeCloseTo(before, 0);
    hold();
  }
  finish();
  expect(document.querySelector(".calendar-pager time")?.getAttribute("datetime")).toBe(
    "2026-04-15",
  );
});

it("leaves the period heading and visible episode readable while the dates unfold", async () => {
  const { fold } = await open();
  const left = fold.getBoundingClientRect().left;
  press("Month");
  const heading = page.getByRole("heading", { name: "April 2026" }).element();
  const row = page
    .getByRole("link", { name: /Night Train/ })
    .first()
    .element()
    .closest("section");
  if (!row) throw Error("Missing April episode");
  for (const item of [heading, row]) {
    expect(item.getBoundingClientRect().left).toBeCloseTo(left, 1);
    expect(getComputedStyle(item).opacity).toBe("1");
  }
});

it.each(["Save Data", "2 GB of memory"])(
  "switches periods, views and dates without animation under %s",
  async (policy) => {
    const { fold } = await open();
    const host = fold.closest(".calendar-page");
    const selector = host?.querySelector(".calendar-views");
    if (!host || !selector) throw Error("Missing calendar controls");
    if (policy === "Save Data")
      await cdp().send("Emulation.setDataSaverOverride", { dataSaverEnabled: true });
    else Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: 2 });
    try {
      for (const label of ["Month", "Previous month", "Next month", "Week", "Next week"]) {
        press(label);
        const control = page.getByRole("button", { name: label, exact: true }).element();
        expect(document.activeElement).toBe(control);
        if (label === "Month" || label === "Week")
          expect(control.getAttribute("aria-pressed")).toBe("true");
        expect.soft(selector.getAnimations({ subtree: true }), label).toHaveLength(0);
        expect.soft(host.getAnimations({ subtree: true }), label).toHaveLength(0);
      }
      expect(host.querySelector(".calendar-pager time")?.getAttribute("datetime")).toBe(
        "2026-04-22",
      );
      await expect.element(page.getByRole("button", { name: "Back to today" })).toBeVisible();
      press("Back to today");
      expect(document.activeElement).toBe(host.querySelector(".calendar-title"));
      expect.soft(host.getAnimations({ subtree: true })).toHaveLength(0);
      press("Month");
      const date = fold.querySelector<HTMLAnchorElement>('a[href="#airing-2026-04-22"]');
      if (!date) throw Error("Missing April 22 link");
      for (let visit = 0; visit < 2; visit++) {
        date.focus();
        flushSync(() => {
          date.click();
        });
        expect(document.activeElement).toBe(host.querySelector("#airing-2026-04-22"));
        expect.soft(host.getAnimations({ subtree: true }), "date").toHaveLength(0);
      }
    } finally {
      if (policy === "Save Data") await cdp().send("Emulation.setDataSaverOverride", {});
      else Reflect.deleteProperty(navigator, "deviceMemory");
    }
  },
);
