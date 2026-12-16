import { flushSync } from "react-dom";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { cancelNextClick, expectNativeClick } from "../../tests/compact-target";
import { Shell } from "../../ui/shell";
import { Calendar } from "./Calendar";
import "../../ui/tokens.css";

const today = "2026-12-31";
const newYear = "2027-01-01";
const original = location.href;
const load = vi.fn(() => Promise.resolve([]));
let cleanup: () => void;
afterEach(() => {
  cleanup();
  history.replaceState(null, "", original);
  load.mockClear();
});

function open(openNext = false) {
  cleanup = mount(
    <Calendar
      openNext={openNext}
      today={today}
      load={load}
      shows={[
        series("Midnight", {
          episodes: [
            episode(1, { airDate: today, watched: true }),
            episode(2, { airDate: newYear }),
            episode(3, { airDate: newYear, watched: true }),
            episode(4, { airDate: "2027-01-26" }),
          ],
        }),
        series("Retired", { status: "dropped", episodes: [episode(5, { airDate: newYear })] }),
      ]}
      airtimes={{ "2": Date.parse("2027-01-01T00:30:00Z") / 1000 }}
    />,
  );
}

it.each(["Today", "another date"])("respects %s activated without prior focus", (action) => {
  open(true);
  const control =
    action === "Today"
      ? page.getByRole("button", { name: "Back to today" })
      : page.getByRole("button", { name: /Thu 31 1 ep/ });
  const target = control.element();
  if (!(target instanceof HTMLButtonElement)) throw Error("Missing calendar control");
  target.click();
  return expect
    .element(page.getByRole("button", { name: "Back to today" }), { timeout: 600 })
    .not.toBeInTheDocument();
});

it.each(["normal motion", "Save Data", "2 GB", "reduced motion"])(
  "keeps the Next Airing impression consistent on the strip and pager with %s",
  async (mode) => {
    const browser = cdp();
    if (mode === "Save Data")
      await browser.send("Emulation.setDataSaverOverride", { dataSaverEnabled: true });
    if (mode === "2 GB")
      Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: 2 });
    if (mode === "reduced motion")
      await browser.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
    try {
      await page.viewport(360, 800);
      open(true);
      const chosen = page.getByRole("button", { name: /Fri Jan 1 2 ep/ });
      const date = chosen.element().querySelector("strong");
      const stamp = document.querySelector(".calendar-pager time");
      if (!date || !stamp) throw Error("Missing next date");
      const effect = mode === "normal motion" ? "airing-impression" : "none";
      expect.soft(getComputedStyle(date).animationName).toBe(effect);
      expect(getComputedStyle(stamp).animationName).toBe("none");
      await page.viewport(800, 360);
      expect.soft(getComputedStyle(stamp).animationName).toBe(effect);
      expect(getComputedStyle(date).animationName).toBe("none");
      expect(stamp.getAttribute("datetime")).toBe(newYear);
      await expect
        .element(chosen)
        .toHaveAccessibleDescription("Next airing · Friday 1 January, 2 episodes");
    } finally {
      if (mode === "Save Data") await browser.send("Emulation.setDataSaverOverride", {});
      if (mode === "2 GB") Reflect.deleteProperty(navigator, "deviceMemory");
      if (mode === "reduced motion")
        await browser.send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);

it("presses the next date into the strip without moving Today or the airing count", async () => {
  await page.viewport(360, 800);
  open(true);
  const strip = page.getByRole("group", { name: "Air dates" });
  const chosen = strip.getByRole("button", { name: /Fri Jan 1 2 ep/ });
  const date = chosen.element().querySelector("strong");
  if (!date) throw Error("Missing day number");
  expect(date.getAnimations().length).toBeGreaterThan(0);
  const before = chosen.element().getBoundingClientRect().height;
  await Promise.all(date.getAnimations().map((animation) => animation.finished));
  expect(chosen.element().getBoundingClientRect().height).toEqual(before);
  await expect
    .element(chosen)
    .toHaveAccessibleDescription("Next airing · Friday 1 January, 2 episodes");
  await expect
    .element(strip.getByRole("button", { name: /Thu 31 1 ep/ }))
    .toHaveAttribute("aria-current", "date");
  await expect.element(chosen).not.toHaveAttribute("aria-current");
  await page.getByRole("button", { name: "Back to today" }).click();
  await expect.element(page.getByRole("button", { name: "Back to today" })).not.toBeInTheDocument();
});

it.each([320, 390, 1440])(
  "jumps across the year, then unfolds the chosen month at %i",
  async (width) => {
    await page.viewport(width, 844);
    open();
    const week = page.getByRole("group", { name: "Air dates" });
    const friday = week.getByRole("button", { name: /Fri Jan 1 2 ep/ });
    await expect.element(friday, { timeout: 500 }).toBeVisible();
    await expect.element(friday).toHaveAccessibleDescription("Friday 1 January, 2 episodes");
    expect(week.getByRole("button").all()).toHaveLength(2);
    await expect.element(week.getByText("Dec", { exact: true }), { timeout: 350 }).toBeVisible();
    await expect.element(week.getByText("Jan", { exact: true }), { timeout: 350 }).toBeVisible();
    const box = friday.element().getBoundingClientRect();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    friday.element().focus();
    await userEvent.keyboard("{Enter}");
    expect(document.activeElement?.id).toBe("airing-" + newYear);
    await expect.element(page.getByText("00:30 UTC")).toBeVisible();
    const month = page.getByRole("button", { name: "Month", exact: true });
    await month.click();
    await expect.element(month).toHaveFocus();
    await expect
      .element(page.getByRole("heading", { name: "January 2027" }), { timeout: 500 })
      .toBeVisible();
    const later = week.getByRole("link", { name: /26 January, 1 episode/ });
    await later.click();
    expect(document.activeElement?.id).toBe("airing-2027-01-26");
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await expect.element(week.getByRole("button", { name: /Tue 26 1 ep/ })).toBeVisible();
    expect(document.body.scrollWidth).toBeLessThanOrEqual(width);
    await page.getByRole("button", { name: "Back to today", exact: true }).click();
    await expect
      .element(week.getByRole("button", { name: /Thu 31 1 ep/ }))
      .toHaveAttribute("aria-current", "date");
    expect(load).not.toHaveBeenCalled();
  },
);

it("follows a month date only on an uncanceled plain click or Enter", async () => {
  open(true);
  await page.getByRole("button", { name: "Month", exact: true }).click();
  const date = page.getByRole("link", { name: /26 January, 1 episode/ });
  const link = date.element();
  link.focus();
  await expectNativeClick(link, "modified click");
  cancelNextClick();
  await userEvent.keyboard("{Enter}");
  await expect.element(date).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(document.activeElement?.id).toBe("airing-2027-01-26");
});

it("carries a chosen month date into Week instead of reopening today's week", async () => {
  open();
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("link", { name: /1 January, 2 episodes/ }).click();
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect.element(page.getByText("00:30 UTC"), { timeout: 600 }).toBeVisible();
});

it("keeps an already loaded boundary week when choosing a day in the previous month", async () => {
  cleanup = mount(
    <Calendar
      today="2026-12-06"
      load={load}
      shows={[series("Autumn Leaves", { episodes: [episode(1, { airDate: "2026-10-31" })] })]}
    />,
  );
  const back = page.getByRole("button", { name: "Previous week" });
  for (let i = 0; i < 5; i++) await back.click();
  await page.getByRole("button", { name: /Sat 31 1 ep/ }).click();
  expect(load).not.toHaveBeenCalled();
  await expect.element(page.getByText("Autumn Leaves")).toBeVisible();
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await expect.poll(() => load.mock.calls.length).toBe(1);
});

it("brings the beginning of a packed day above the phone tabs", async () => {
  await page.viewport(390, 844);
  cleanup = mount(
    <Calendar
      today={today}
      load={load}
      shows={[
        series("Festival", {
          episodes: Array.from({ length: 17 }, (_, i) =>
            episode(i + 1, { airDate: i < 2 ? today : newYear }),
          ),
        }),
      ]}
    />,
  );
  await page.getByRole("button", { name: /Fri Jan 1 15 ep/ }).click();
  expect(document.activeElement?.getBoundingClientRect().top).toBeLessThan(32);
  expect(document.activeElement?.getBoundingClientRect().top).toBeGreaterThan(0);
});

it("follows Today at a UTC week boundary", async () => {
  function Clock() {
    const [now, setNow] = useState("2027-01-03");
    return (
      <>
        <button
          onClick={() => {
            setNow("2027-01-04");
          }}
        >
          Midnight
        </button>
        <Calendar
          today={now}
          load={load}
          shows={[series("Winter", { episodes: [episode(1, { airDate: "2027-01-04" })] })]}
        />
      </>
    );
  }
  cleanup = mount(<Clock />);
  await page.getByRole("button", { name: "Midnight" }).click();
  await expect.element(page.getByText("Winter"), { timeout: 500 }).toBeVisible();
});

function expectInside(cell: Element, text: Node) {
  const range = document.createRange();
  range.selectNodeContents(text);
  const box = cell.getBoundingClientRect();
  for (const rect of range.getClientRects()) {
    expect(rect.left, text.textContent ?? "").toBeGreaterThanOrEqual(box.left);
    expect(rect.right, text.textContent ?? "").toBeLessThanOrEqual(box.right);
  }
}

it.each([
  [320, 568, "2026-12-14"],
  [360, 800, "2026-12-14"],
  [360, 800, "2026-09-28"],
  [800, 360, "2026-09-28"],
] as const)(
  "fits all seven columns at doubled text, %i × %i from %s",
  async (width, height, start) => {
    await page.viewport(width, height);
    const root = document.documentElement.style;
    const size = root.fontSize;
    try {
      root.fontSize = "200%";
      const end = start === "2026-12-14" ? "2026-12-20" : "2026-09-30";
      cleanup = mount(
        <Calendar
          today={start}
          load={load}
          shows={[
            series("Festival", {
              episodes: Array.from({ length: 13 }, (_, i) =>
                episode(i + 1, { airDate: i ? end : start }),
              ),
            }),
          ]}
        />,
      );
      await document.fonts.ready;
      const group = page.getByRole("group", { name: "Air dates" });
      expect(group.getByRole("button", { name: /1 ep/ }).all()).toHaveLength(1);
      expect(group.getByRole("button", { name: /12 ep/ }).all()).toHaveLength(1);
      const cells = group.element().querySelectorAll(".calendar-strip > *");
      expect(cells).toHaveLength(7);
      for (const cell of cells) {
        expect(cell.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
        expect(cell.scrollWidth).toBeLessThanOrEqual(cell.clientWidth);
        for (const text of cell.querySelectorAll("span, b, strong, small"))
          expectInside(cell, text);
      }
      await page.getByRole("button", { name: "Month", exact: true }).click();
      const dates = group.element().querySelectorAll(".calendar-cell");
      expect(dates.length).toBeGreaterThanOrEqual(30);
      for (const date of dates) {
        const text = date.firstChild?.firstChild;
        if (!text) throw Error("Missing month date");
        expectInside(date, text);
        expect(date.scrollWidth).toBeLessThanOrEqual(date.clientWidth);
      }
      expect(document.body.scrollWidth).toBeLessThanOrEqual(width);
    } finally {
      root.fontSize = size;
    }
  },
);

it.each([
  [360, 800],
  [390, 844],
  [800, 360],
])(
  "keeps keyboard focus on Month dates above the chapter tabs at %i × %i",
  async (width, height) => {
    await page.viewport(width, height);
    const root = document.documentElement.style;
    const size = root.fontSize;
    const date = "2026-09-28";
    try {
      root.fontSize = "200%";
      cleanup = mount(
        <Shell path="/calendar" date={date}>
          <Calendar
            today={date}
            load={load}
            shows={[
              series("Festival", {
                episodes: [date, "2026-09-29", "2026-09-30"].map((airDate, i) =>
                  episode(i + 1, { airDate }),
                ),
              }),
            ]}
          />
        </Shell>,
      );
      await document.fonts.ready;
      await page.getByRole("button", { name: "Month", exact: true }).click();
      const dates = page.getByRole("group", { name: "Air dates" }).getByRole("link");
      await expect.element(dates.first()).toBeVisible();
      await Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished),
      );
      page.getByRole("button", { name: "Next month" }).element().focus();
      const dock = document.querySelector(".mast");
      if (!dock) throw Error("Missing chapter tabs");
      for (const link of dates.all()) {
        await userEvent.tab();
        await expect.element(link).toHaveFocus();
        const rect = link.element().getBoundingClientRect();
        expect(rect.bottom).toBeLessThanOrEqual(dock.getBoundingClientRect().top);
        expect(
          link
            .element()
            .contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
        ).toBe(true);
      }
    } finally {
      root.fontSize = size;
    }
  },
);

it.each(["week", "month"])(
  "prints the chosen date on arrival, including a repeat in %s",
  async (view) => {
    await page.viewport(360, 800);
    open();
    if (view === "month") await page.getByRole("button", { name: "Month", exact: true }).click();
    const index = page.getByRole("group", { name: "Air dates" });
    const chosen =
      view === "week"
        ? index.getByRole("button", { name: /Thu 31 1 ep/ })
        : index.getByRole("link", { name: /31 December, 1 episode/ });
    const heading = page.getByRole("heading", { name: /31 Dec.*Today/ }).element();
    const stamp = heading.querySelector("time");
    if (!stamp) throw Error("No date in agenda heading");
    for (let i = 0; i < 2; i++) {
      chosen.element().focus();
      await userEvent.keyboard("{Enter}");
      expect(document.activeElement).toBe(heading.parentElement);
      expect(location.href).toBe(original);
      const ink = stamp
        .getAnimations()
        .find(
          (a) =>
            a.effect instanceof KeyframeEffect && a.effect.getKeyframes().some((k) => k.transform),
        );
      expect(ink).toBeDefined();
      ink?.finish();
    }
  },
);

it.each([360, 1440])(
  "keeps the schedule stationary while tabbing across agendas at %i",
  async (width) => {
    await page.viewport(width, 800);
    cleanup = mount(
      <Calendar
        today="2026-01-05"
        load={load}
        shows={[
          series("Midnight", {
            episodes: Array.from({ length: 28 }, (_, i) =>
              episode(i + 1, { airDate: "2026-01-" + String(i + 1).padStart(2, "0") }),
            ),
          }),
        ]}
      />,
    );
    await page.getByRole("button", { name: "Month", exact: true }).click();
    await document.fonts.ready;
    await Promise.allSettled(document.getAnimations().map((a) => a.finished));
    const rows = page.getByRole("link", { name: /Midnight/ });
    const first = rows.first().element();
    const last = rows.last().element();
    const offset = () => last.getBoundingClientRect().top + scrollY;
    const before = offset();
    first.focus();
    expect(offset()).toBeCloseTo(before);
    await userEvent.tab();
    expect(offset()).toBeCloseTo(before);
    expect(page.getByRole("region").all()).toHaveLength(0);
    expect(page.getByRole("group", { name: /watched/ }).all()).toHaveLength(28);
  },
);

it("carries the cover's next airing across New Year into Month and back until Today", async () => {
  await page.viewport(360, 800);
  open(true);
  const dates = page.getByRole("group", { name: "Air dates" });
  const month = page.getByRole("button", { name: "Month", exact: true });
  await month.click();
  await expect.element(month).toHaveFocus();
  const first = dates.getByRole("link", { name: /Friday 1 January, 2 episodes/ });
  await expect.element(first, { timeout: 500 }).toHaveAccessibleDescription("Next airing");
  await expect.element(first).not.toHaveAttribute("aria-current");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  const friday = dates.getByRole("button", { name: /Fri Jan 1 2 ep/ });
  await expect
    .element(friday)
    .toHaveAccessibleDescription("Next airing · Friday 1 January, 2 episodes");
  await page.getByRole("button", { name: "Back to today" }).click();
  await expect.element(friday).toHaveAccessibleDescription("Friday 1 January, 2 episodes");
});

it("keeps the marked date inside the sheet when the period heading changes height", async () => {
  await page.viewport(360, 800);
  cleanup = mount(
    <Calendar
      today="2026-12-15"
      openNext
      load={load}
      shows={[series("Winter", { episodes: [episode(1, { airDate: "2026-12-17" })] })]}
    />,
  );
  await document.fonts.ready;
  const fold = page.getByRole("group", { name: "Air dates" }).element();
  const button = page.getByRole("button", { name: "Month", exact: true }).element();
  if (!(button instanceof HTMLButtonElement)) throw Error("Missing month control");
  flushSync(() => {
    button.click();
  });
  const date = page.getByRole("link", { name: /17 December, 1 episode/ }).element();
  expect(date.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    fold.getBoundingClientRect().bottom,
  );
});
