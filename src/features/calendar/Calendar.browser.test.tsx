import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { Calendar } from "./Calendar";
import "../../ui/tokens.css";

function deferredAirings() {
  type Series = ReturnType<typeof series>[];
  let resolve!: (value: Series) => void;
  const promise = new Promise<Series>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}
let cleanup: () => void;
afterEach(() => {
  cleanup();
});
it.each([390, 1440])(
  "opens a tracked show and browses weeks and months at %i px",
  async (width) => {
    await page.viewport(width, 844);
    const title = "葬送のフリーレンと旅を続ける魔法使いたちの記録";
    const dated = episode(2, { airDate: "2026-04-10", watched: true });
    cleanup = mount(
      <Calendar
        today="2026-04-08"
        load={() => Promise.resolve([])}
        shows={[
          series(title, { episodes: [dated] }),
          series("Dropped", { status: "dropped", episodes: [dated] }),
        ]}
      />,
    );
    const show = page.getByRole("link", { name: new RegExp(title) });
    await expect.element(show).toHaveAttribute("href", "/show/7");
    await expect.element(show).toHaveAccessibleName(/Watched/);
    expect(document.body.textContent).not.toContain("Dropped");
    await page.getByRole("button", { name: "Next week" }).click();
    await expect.element(page.getByText("No episodes this week.")).toBeVisible();
    await page.getByRole("button", { name: "Back to today", exact: true }).click();
    const month = page.getByRole("button", { name: "Month", exact: true });
    await month.click();
    await month.hover();
    const selected = getComputedStyle(month.element());
    expect(selected.color).not.toBe(selected.backgroundColor);
    await expect.element(page.getByRole("heading", { name: "April 2026" })).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: /10 April.*1 episode/ }))
      .toHaveAttribute("href", "#airing-2026-04-10");
    await page.getByRole("button", { name: "Previous month" }).click();
    await expect.element(page.getByText("No episodes this month.")).toBeVisible();
    await page.getByRole("button", { name: "Week", exact: true }).click();
    expect(document.body.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it("pairs today's issue date with watched counts for that day only", async () => {
  cleanup = mount(
    <Calendar
      today="2026-04-08"
      load={() => Promise.resolve([])}
      shows={[
        series("Blue", {
          episodes: [
            episode(1, { airDate: "2026-04-08", watched: true }),
            episode(2, { airDate: "2026-04-08" }),
            episode(3, { airDate: "2026-04-09" }),
          ],
        }),
      ]}
    />,
  );
  await expect
    .element(page.getByRole("heading", { name: /Wed.*08.*Apr.*Today.*1 of 2 watched/ }), {
      timeout: 750,
    })
    .toBeVisible();
  await expect
    .element(page.getByRole("heading", { name: /Thu.*09.*Apr.*0 of 1 watched/ }), { timeout: 750 })
    .toBeVisible();
  expect(document.querySelector("time[aria-current=date]")?.getAttribute("datetime")).toBe(
    "2026-04-08",
  );
});

it("switches views locally across New Year, loads distant dates and retries in place", async () => {
  const dates: string[] = [];
  const pending = deferredAirings();
  cleanup = mount(
    <Calendar
      today="2026-12-31"
      shows={[series("Snow", { episodes: [episode(1, { airDate: "2027-01-01" })] })]}
      airtimes={{ "1": Date.parse("2027-01-01T16:45Z") / 1000 }}
      load={async (day: string) => {
        dates.push(day);
        if (dates.length === 1) throw Error("Offline");
        return pending.promise;
      }}
    />,
  );
  await expect.element(page.getByText("16:45 UTC")).toBeVisible();
  await page.getByRole("button", { name: "Month", exact: true }).click();
  const next = page.getByRole("button", { name: "Next month" });
  await next.click();
  await expect.element(page.getByText("Snow")).toBeVisible();
  expect(dates).toEqual([]);
  await next.click();
  const retry = page.getByRole("button", { name: "Retry calendar" });
  await expect.element(retry, { timeout: 800 }).toBeVisible();
  await retry.click();
  await expect.element(page.getByText("Loading air dates…")).toBeVisible();
  expect(document.body.textContent).not.toContain("No episodes this month.");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  expect(dates).toEqual(["2027-02-01", "2027-02-01"]);
  pending.resolve([series("Thaw", { episodes: [episode(2, { airDate: "2027-02-26" })] })]);
  await expect.element(page.getByText("Thaw")).toBeVisible();
  await page.getByRole("button", { name: "Back to today", exact: true }).click();
  await expect.element(page.getByText("Snow")).toBeVisible();
});

it("ignores a slower response after paging ahead", async () => {
  const delayed = deferredAirings();
  cleanup = mount(
    <Calendar
      today="2026-12-31"
      shows={[]}
      load={(day) =>
        day === "2027-02-01"
          ? delayed.promise
          : Promise.resolve([
              series("Spring", { episodes: [episode(1, { airDate: "2027-03-10" })] }),
            ])
      }
    />,
  );
  await page.getByRole("button", { name: "Month", exact: true }).click();
  const next = page.getByRole("button", { name: "Next month" });
  await next.click();
  await next.click();
  await expect.element(page.getByText("Loading air dates…")).toBeVisible();
  await next.click();
  await expect.element(page.getByText("Spring")).toBeVisible();
  delayed.resolve([]);
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await expect.element(page.getByText("Spring"), { timeout: 600 }).toBeVisible();
});
it("identifies specials separately from regular episodes", () => {
  cleanup = mount(
    <Calendar
      today="2026-04-08"
      load={() => Promise.resolve([])}
      shows={[
        series("Movie night", {
          episodes: [episode(7, { seasonNumber: 0, airDate: "2026-04-08" })],
        }),
      ]}
    />,
  );
  expect(page.getByRole("link").element().textContent).toContain("Special 7");
});

it.each([320, 390, 1440])(
  "turns the date and schedule together across the year at %i",
  async (width) => {
    await page.viewport(width, 844);
    cleanup = mount(
      <Calendar
        today="2026-12-28"
        shows={[series("Lanterns", { episodes: [episode(1, { airDate: "2027-01-04" })] })]}
        load={() => Promise.resolve([])}
      />,
    );
    const next = page.getByRole("button", { name: "Next week" });
    const back = page.getByRole("button", { name: "Previous week" });
    const stamp = () => document.querySelector(".calendar-pager time");
    const x = next.element().getBoundingClientRect().x;
    await next.click();
    expect(stamp()?.textContent).toBe("4 Jan");
    expect(stamp()?.getAttribute("datetime")).toBe("2027-01-04");
    expect(next.element().getBoundingClientRect().x).toBeCloseTo(x);
    expect(document.activeElement).toBe(next.element());
    expect(document.querySelector(".calendar-pager")?.textContent).not.toContain("Today");
    const direction = () => {
      for (const selector of [
        ".calendar-pager time",
        ".calendar-title",
        ".calendar-fold",
        ".calendar-day, .calendar-empty",
      ]) {
        const node = document.querySelector(selector);
        const turn = node
          ?.getAnimations()
          .find(
            (a) =>
              a.effect instanceof KeyframeEffect &&
              a.effect.getKeyframes().some((k) => k.translate),
          );
        expect(turn, selector).toBeDefined();
        if (turn?.effect instanceof KeyframeEffect) {
          const start = String(turn.effect.getKeyframes()[0]?.translate);
          expect(start.startsWith("-")).toBe(stamp()?.textContent === "Today");
        }
      }
    };
    direction();
    await back.click();
    expect(stamp()?.textContent).toBe("Today");
    direction();
    await page.getByRole("button", { name: "Month", exact: true }).click();
    await page.getByRole("button", { name: "Next month" }).click();
    expect(stamp()?.textContent).toBe("Jan ’27");
    await page.getByRole("button", { name: "Back to today" }).click();
    expect(stamp()?.getAttribute("datetime")).toBe("2026-12-28");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it("slides the selection and opens the grid from the existing week, including a mid-turn reversal", async () => {
  await page.viewport(390, 844);
  cleanup = mount(
    <Calendar
      today="2026-04-14"
      shows={[series("Lanterns", { episodes: [episode(1, { airDate: "2026-04-14" })] })]}
      load={() => Promise.resolve([])}
    />,
  );
  const views = page.getByRole("group", { name: "Calendar view" }).element();
  const fold = page.getByRole("group", { name: "Air dates" }).element();
  await document.fonts.ready;
  const initialHeight = fold.getBoundingClientRect().height;
  const position = () => new DOMMatrix(getComputedStyle(views, "::before").transform).m41;
  const start = position();
  expect(views.getAnimations({ subtree: true })).toHaveLength(0);
  const month = page.getByRole("button", { name: "Month", exact: true });
  await month.click();
  await expect.poll(position, { timeout: 400, interval: 5 }).toBeGreaterThan(start);
  expect(position()).toBeLessThan(views.clientWidth / 2);
  expect(fold.getBoundingClientRect().height).toBeGreaterThan(initialHeight);
  expect(fold.getBoundingClientRect().height).toBeLessThan(fold.scrollHeight);
  expect(document.activeElement).toBe(month.element());
  const week = page.getByRole("button", { name: "Week", exact: true });
  await week.click();
  expect(position()).toBeGreaterThan(start);
  await expect.poll(position, { timeout: 600 }).toBe(start);
  await expect
    .poll(() => fold.getBoundingClientRect().height, { timeout: 750 })
    .toBeCloseTo(initialHeight);
  expect(document.activeElement).toBe(week.element());
});

it("exposes a complete keyboard focus ring around both arrows", () => {
  cleanup = mount(<Calendar today="2026-04-08" shows={[]} load={() => Promise.resolve([])} />);
  for (const name of ["Next week", "Previous week"]) {
    const arrow = page.getByRole("button", { name }).element();
    arrow.focus();
    const parent = arrow.parentElement;
    if (!parent) throw Error("Missing pager");
    const style = getComputedStyle(arrow);
    const outside = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
    expect(getComputedStyle(parent).overflow === "visible" || outside <= 0).toBe(true);
  }
});
