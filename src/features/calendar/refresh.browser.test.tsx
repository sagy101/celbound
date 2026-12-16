import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { Shell } from "../../ui/shell";
import { Calendar } from "./Calendar";
import "../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
});
function control(element: Element) {
  if (!(element instanceof HTMLElement)) throw new Error("Expected an HTML control");
  return element;
}
const previous = page.getByRole("button", { name: "Previous month" });
const row = page.getByRole("link", { name: /Moon Train/ });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const listing = (watched: boolean) => [
  series("Moon Train", { episodes: [episode(1, { airDate: "2026-10-08", watched })] }),
];

async function browse(load: () => Promise<ReturnType<typeof listing>>, shell = false) {
  function Reader() {
    const [updatedAt, update] = useState(1);
    return (
      <>
        <button
          onClick={() => {
            update((value) => value + 1);
          }}
        >
          Resume
        </button>
        <Calendar today="2026-12-14" shows={[]} load={load} updatedAt={updatedAt} />
      </>
    );
  }
  cleanup = mount(
    shell ? (
      <Shell path="/calendar" date="2026-12-14">
        <Reader />
      </Shell>
    ) : (
      <Reader />
    ),
  );
  await button("Month").click();
  await previous.click();
  await previous.click();
  if (!shell) await expect.element(row.first()).toBeVisible();
}

it("holds the previous schedule while refreshing and leaves errors on explicit Retry", async () => {
  let fail!: () => void;
  const held = new Promise<ReturnType<typeof listing>>((_, reject) => {
    fail = () => {
      reject(new Error("Offline"));
    };
  });
  const load = vi
    .fn<() => Promise<ReturnType<typeof listing>>>()
    .mockResolvedValueOnce(listing(false))
    .mockReturnValueOnce(held)
    .mockResolvedValue(listing(true));
  await browse(load);
  await button("Resume").click();
  await expect.poll(() => load.mock.calls.length).toBe(2);
  await expect.element(row).toBeVisible();
  fail();
  const retry = button("Retry calendar");
  await expect.element(retry).toBeVisible();
  await expect.element(row).toBeVisible();
  await button("Resume").click();
  await expect.element(retry).toBeVisible();
  expect(load).toHaveBeenCalledTimes(2);
  await retry.click();
  await expect.element(row).toHaveAccessibleName(/Watched/);
  expect(load).toHaveBeenCalledTimes(3);
});

it("does not let an old response overwrite the later selection or refresh an offscreen month", async () => {
  let finish!: (shows: ReturnType<typeof listing>) => void;
  const held = new Promise<ReturnType<typeof listing>>((resolve) => {
    finish = resolve;
  });
  const load = vi
    .fn<() => Promise<ReturnType<typeof listing>>>()
    .mockResolvedValueOnce(listing(false))
    .mockReturnValueOnce(held)
    .mockResolvedValue(listing(false));
  await browse(load);
  await button("Resume").click();
  await expect.poll(() => load.mock.calls.length).toBe(2);
  await button("Back to today").click();
  await button("Resume").click();
  finish(listing(true));
  await expect.element(page.getByText("No episodes this month.")).toBeVisible();
  expect(load).toHaveBeenCalledTimes(2);
  await previous.click();
  await previous.click();
  await expect.poll(() => load.mock.calls.length).toBe(3);
  await expect.element(row).not.toHaveAccessibleName(/Watched/);
});

it("keeps long words together at double text size without moving the title when a tick arrives", async () => {
  await page.viewport(360, 800);
  const root = document.documentElement.style;
  const original = root.fontSize;
  root.fontSize = "200%";
  try {
    const load = vi
      .fn<() => Promise<ReturnType<typeof listing>>>()
      .mockResolvedValueOnce(listing(false))
      .mockResolvedValue(listing(true));
    await browse(load);
    await document.fonts.ready;
    await Promise.all(document.getAnimations().map((animation) => animation.finished));
    const title = page.getByText("Moon Train").element();
    const range = document.createRange();
    range.selectNodeContents(title);
    const old = title.getBoundingClientRect();
    expect(range.getClientRects()).toHaveLength(1);
    await button("Resume").click();
    await expect.element(row).toHaveAccessibleName(/Watched/);
    expect(title.getBoundingClientRect().width).toBe(old.width);
    expect(title.getBoundingClientRect().left).toBe(old.left);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
  } finally {
    root.fontSize = original;
  }
});

it("keeps Retry visible without displacing a focused episode far down the schedule", async () => {
  await page.viewport(360, 440);
  const load = vi
    .fn<() => Promise<ReturnType<typeof listing>>>()
    .mockResolvedValueOnce(listing(false))
    .mockRejectedValueOnce(new Error("Offline"));
  await browse(load);
  const link = control(row.element());
  link.focus();
  link.scrollIntoView({ block: "center" });
  const top = link.getBoundingClientRect().top;
  control(button("Resume").element()).click();
  await expect.element(button("Retry calendar")).toBeVisible();
  const warning = page.getByRole("alert").element().getBoundingClientRect();
  expect(warning.top).toBeGreaterThanOrEqual(0);
  expect(warning.bottom).toBeLessThanOrEqual(top);
  expect(link.getBoundingClientRect().top).toBeCloseTo(top, 0);
  expect(link).toHaveFocus();
});

it.each(["moved", "removed", "empty", "left"])(
  "returns focus after the schedule changes (%s)",
  async (change) => {
    const replacement = series("River", {
      tmdbId: 8,
      episodes: [episode(2, { airDate: "2026-10-08" })],
    });
    const updated = change === "empty" ? [] : [replacement];
    if (change === "moved")
      updated.push(series("Moon Train", { episodes: [episode(1, { airDate: "2026-10-09" })] }));
    let finish!: () => void;
    const load = vi
      .fn<() => Promise<ReturnType<typeof listing>>>()
      .mockResolvedValueOnce(listing(false))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => {
              resolve(updated);
            };
          }),
      );
    await browse(load);
    await button("Resume").click();
    await expect.poll(() => load.mock.calls.length).toBe(2);
    control(row.element()).focus();
    if (change === "left") control(button("Month").element()).focus();
    finish();
    await expect.element(page.getByText("Checking air dates…")).not.toBeInTheDocument();
    const target =
      change === "left"
        ? button("Month")
        : change === "empty"
          ? page.getByRole("heading", { name: "October 2026" })
          : change === "moved"
            ? row
            : page.getByRole("link", { name: /River/ });
    expect(target.element()).toHaveFocus();
  },
);

it("retries beside a visible row after the reader scrolled away from the last focus", async () => {
  await page.viewport(360, 800);
  const schedule = [
    series("Moon Train", {
      episodes: Array.from({ length: 30 }, (_, i) => episode(i + 1, { airDate: "2026-10-08" })),
    }),
  ];
  const load = vi
    .fn<() => Promise<typeof schedule>>()
    .mockResolvedValueOnce(schedule)
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValue(schedule);
  await browse(load);
  await Promise.all(document.getAnimations().map((animation) => animation.finished));
  control(row.last().element()).focus();
  row.nth(8).element().scrollIntoView({ block: "center" });
  const reading = window.scrollY;
  control(button("Resume").element()).click();
  await button("Retry calendar").click();
  expect(window.scrollY).toBeCloseTo(reading, 0);
  expect(row.all().some((link) => link.element() === document.activeElement)).toBe(true);
  const focused = document.activeElement?.getBoundingClientRect();
  expect(focused?.top).toBeGreaterThanOrEqual(0);
  expect(focused?.bottom).toBeLessThanOrEqual(innerHeight);
});

it.each(["week", "month", "agenda", "empty", "left", "blur", "abandoned"])(
  "preserves the keyboard position when a late refresh removes the focused date (%s)",
  async (place) => {
    await page.viewport(360, 800);
    let finish!: () => void;
    const held = new Promise<ReturnType<typeof listing>>((resolve) => {
      finish = () => {
        resolve(
          place === "empty"
            ? []
            : [series("Moon Train", { episodes: [episode(1, { airDate: "2026-10-09" })] })],
        );
      };
    });
    const load = vi
      .fn<() => Promise<ReturnType<typeof listing>>>()
      .mockResolvedValueOnce(listing(false))
      .mockReturnValueOnce(held);
    await browse(load);
    const weekly = place === "week" || place === "agenda";
    if (weekly) {
      await button("Week").click();
      await button("Previous week").click();
    }
    await button("Resume").click();
    await expect.element(page.getByText("Checking air dates…")).toBeVisible();
    const day = weekly
      ? page.getByRole("button", { name: /Thu 8 1 ep/ })
      : page.getByRole("link", { name: /8 October/ });
    day.element().focus();
    if (place === "agenda") {
      control(day.element()).click();
      expect(document.activeElement?.id).toBe("airing-2026-10-08");
    }
    if (place === "left" || place === "abandoned") button("Month").element().focus();
    if (place === "abandoned") control(button("Month").element()).blur();
    if (place === "blur") control(day.element()).blur();
    finish();
    await expect.element(page.getByText("Checking air dates…")).not.toBeInTheDocument();
    if (place === "blur" || place === "abandoned") {
      expect(document.activeElement).toBe(document.body);
      return;
    }
    if (place === "agenda") {
      expect(document.activeElement?.id).toBe("airing-2026-10-09");
      return;
    }
    const target =
      place === "left"
        ? button("Month")
        : place === "empty"
          ? page.getByRole("heading", { name: "October 2026" })
          : weekly
            ? page.getByRole("button", { name: /Fri 9 1 ep/ })
            : page.getByRole("link", { name: /9 October/ });
    expect(target.element()).toHaveFocus();
  },
);

it.each(["empty", "behind dock"])(
  "shows a visible return point after calendar Retry · %s",
  async (state) => {
    await page.viewport(800, 360);
    const schedule =
      state === "empty"
        ? []
        : [
            series("Moon Train", {
              episodes: Array.from({ length: 16 }, (_, i) =>
                episode(i + 1, { airDate: "2026-10-08" }),
              ),
            }),
          ];
    const load = vi
      .fn<() => Promise<typeof schedule>>()
      .mockResolvedValueOnce(schedule)
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValue(schedule);
    await browse(load, true);
    await expect.element(page.getByRole("heading", { name: "October 2026" })).toBeVisible();
    await document.fonts.ready;
    await Promise.allSettled(document.getAnimations().map((a) => a.finished));
    if (state === "empty") {
      window.scrollTo(0, document.body.scrollHeight);
    } else {
      const episode = row.nth(8).element();
      control(episode).focus();
      window.scrollBy(0, episode.getBoundingClientRect().bottom - innerHeight + 2);
    }
    const offset = scrollY;
    control(button("Resume").element()).click();
    const retry = button("Retry calendar");
    await expect.element(retry).toBeVisible();
    await retry.click();
    await expect.element(retry).not.toBeInTheDocument();
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) throw Error("Missing return target");
    if (state === "empty") {
      expect(active).toHaveTextContent("October 2026");
      await expect
        .element(page.getByRole("status").filter({ hasText: "No episodes this month." }), {
          timeout: 500,
        })
        .toBeVisible();
    } else {
      expect(row.all().some((link) => link.element() === active)).toBe(true);
      expect(scrollY).toBe(offset);
    }
    const dock = page.getByRole("navigation").element().getBoundingClientRect();
    expect(active.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
    expect(active.getBoundingClientRect().bottom).toBeLessThanOrEqual(dock.top);
  },
);

it.each(["first load", "refresh"])(
  "shows a contrasting keyboard Retry ring on %s",
  async (stage) => {
    const load = vi.fn<() => Promise<ReturnType<typeof listing>>>();
    if (stage === "refresh") load.mockResolvedValueOnce(listing(false));
    load.mockRejectedValue(new Error("Offline"));
    await browse(load, true);
    if (stage === "refresh") {
      await expect.element(row).toBeVisible();
      await button("Resume").click();
    }
    const retry = button("Retry calendar");
    await expect.element(retry).toBeVisible();
    await userEvent.tab();
    const target = control(retry.element());
    target.focus();
    const luminance = (color: string) => {
      const rgb = color.match(/[\d.]+/g)?.map((channel) => {
        const v = Number(channel) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      if (rgb?.length !== 3) throw Error("Expected opaque colour");
      const [r = 0, g = 0, b = 0] = rgb;
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const style = getComputedStyle(target);
    expect(parseFloat(style.outlineWidth)).toBeGreaterThanOrEqual(2);
    const ring = luminance(style.outlineColor);
    const backdrop = luminance(
      parseFloat(style.outlineOffset) < 0
        ? style.backgroundColor
        : getComputedStyle(page.getByRole("alert").element()).backgroundColor,
    );
    expect(
      (Math.max(ring, backdrop) + 0.05) / (Math.min(ring, backdrop) + 0.05),
    ).toBeGreaterThanOrEqual(3);
  },
);

it.each(["success", "failure"])(
  "keeps an opening sheet in motion when a delayed refresh ends in %s",
  async (outcome) => {
    let finish!: () => void;
    const delayed = new Promise<ReturnType<typeof listing>>((resolve, reject) => {
      finish = () => {
        if (outcome === "success") resolve(listing(true));
        else reject(new Error("Offline"));
      };
    });
    const load = vi
      .fn<() => Promise<ReturnType<typeof listing>>>()
      .mockResolvedValueOnce(listing(false))
      .mockReturnValueOnce(delayed);
    await browse(load);
    await button("Week").click();
    const fold = page.getByRole("group", { name: "Air dates" }).element();
    for (const motion of fold.getAnimations({ subtree: true })) motion.finish();
    await button("Resume").click();
    await expect.element(page.getByText("Checking air dates…")).toBeVisible();
    await button("Month").click();
    for (const motion of fold.getAnimations({ subtree: true })) {
      motion.pause();
      motion.currentTime = 50;
    }
    const grid = fold.querySelector(".calendar-index");
    if (!grid) throw Error("Missing calendar grid");
    const before = fold.getBoundingClientRect().height;
    const crease = getComputedStyle(grid).clipPath;
    expect(crease).not.toBe("none");
    finish();
    if (outcome === "success") {
      await expect.element(row).toHaveAccessibleName(/Watched/);
    } else {
      await expect.element(button("Retry calendar")).toBeVisible();
    }
    expect(fold.getBoundingClientRect().height).toBeCloseTo(before, 1);
    expect(getComputedStyle(grid).clipPath).toBe(crease);
    for (const motion of fold.getAnimations({ subtree: true })) motion.finish();
    expect(fold.getBoundingClientRect().height).toBeGreaterThan(before);
  },
);

it("returns keyboard focus to Month clear of the failed refresh alert", async () => {
  await page.viewport(360, 800);
  const root = document.documentElement.style;
  const original = root.fontSize;
  root.fontSize = "200%";
  try {
    const schedule = [
      series("Moon Train", {
        episodes: Array.from({ length: 24 }, (_, i) => episode(i + 1, { airDate: "2026-10-08" })),
      }),
    ];
    const load = vi
      .fn<() => Promise<typeof schedule>>()
      .mockResolvedValueOnce(schedule)
      .mockRejectedValueOnce(new Error("Offline"));
    await browse(load, true);
    await expect.element(row.first()).toBeVisible();
    await document.fonts.ready;
    window.scrollTo(0, document.body.scrollHeight);
    const bookmark = button("Back to calendar controls");
    await expect.element(bookmark).toBeVisible();
    control(button("Resume").element()).click();
    await expect.element(button("Retry calendar")).toBeVisible();
    const alert = page.getByRole("alert").element();
    await Promise.all(alert.getAnimations().map((motion) => motion.finished));
    control(bookmark.element()).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(bookmark).not.toBeInTheDocument();
    const month = button("Month");
    await expect.element(month).toHaveFocus();
    await expect
      .poll(() => month.element().getBoundingClientRect().top)
      .toBeGreaterThanOrEqual(alert.getBoundingClientRect().bottom);
    const target = month.element().getBoundingClientRect();
    const notice = alert.getBoundingClientRect();
    expect(target.top).toBeGreaterThanOrEqual(0);
    expect(target.bottom).toBeLessThanOrEqual(innerHeight);
    expect(
      target.top >= notice.bottom ||
        target.bottom <= notice.top ||
        target.left >= notice.right ||
        target.right <= notice.left,
    ).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    root.fontSize = original;
  }
});
