import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { expectStillWatch, stillModes } from "../../../tests/watch-motion";
import { episode, mount, series } from "./catalog-fixture";
import { ShowPage, type ShowAction } from "./ShowPage";
import "../../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
});
const button = (name: string | RegExp) => page.getByRole("button", { name });
const progress = page.getByRole("progressbar", { name: "Show progress" });
const hero = button(/Next episode .*Mark watched/);
const undo = button("Undo");
const effects = (element: Element) =>
  element.getAnimations({ subtree: true }).filter((a) => a.id.startsWith("watch-"));
const finish = () => {
  effects(document.body).forEach((a) => {
    a.finish();
  });
};

function Reader({
  hold,
  initial = 1,
  undoHold,
}: {
  hold?: Promise<void>;
  initial?: number;
  undoHold?: Promise<void>;
}) {
  const [seen, setSeen] = useState(initial);
  const episodes = [1, 2, 3].map((n) => episode(n, { watched: n <= seen }));
  const show = series("Night train", { episodes, status: seen === 3 ? "completed" : "watching" });
  async function change(action: ShowAction) {
    await hold;
    if (action.kind === "restore") {
      await undoHold;
      setSeen(seen);
      return { undo: { restored: 1, skipped: 0 } };
    }
    setSeen(
      action.kind === "season"
        ? 3
        : action.kind === "episode" && !action.watched
          ? seen - 1
          : seen + 1,
    );
    return { undoToken: "saved" };
  }
  return (
    <>
      <ShowPage
        show={show}
        onChange={change}
        finish={{
          vote: { revision: 0, choice: null },
          save: () => Promise.reject(Error("unexpected vote")),
        }}
      />
      <button
        onClick={() => {
          setSeen(2);
        }}
      >
        Refresh elsewhere
      </button>
    </>
  );
}
it.each(stillModes)("keeps receipts and focus without watch motion under %s", async (mode) => {
  cleanup = mount(<Reader />);
  await expectStillWatch(
    mode,
    button(/Next episode .*Chapter 2/),
    button(/Next episode .*Chapter 3/),
    /Episode marked watched/,
  );
});

it("links the confirmed tick to progress and the next title, and reverses all three on Undo", async () => {
  cleanup = mount(<Reader />);
  expect(effects(document.body)).toHaveLength(0);
  await hero.click();
  const tick = button("Mark S01E02 unwatched");
  await expect.element(undo).toBeVisible();
  expect(hero.element().textContent).toContain("Chapter 3");
  expect(effects(tick.element())).not.toHaveLength(0);
  const prior = hero.element().querySelector('[aria-hidden="true"] strong');
  expect(prior?.textContent).toBe("Chapter 2");
  expect(hero.element().getBoundingClientRect().height).toBeGreaterThan(44);
  expect(
    effects(hero.element().querySelector("strong")?.parentElement ?? hero.element()),
  ).not.toHaveLength(0);
  const fill = effects(progress.element()).at(0);
  expect(fill).toBeDefined();
  fill?.pause();
  if (fill) fill.currentTime = 0;
  const from = progress.element().getBoundingClientRect().width;
  finish();
  const to = progress.element().getBoundingClientRect().width;
  expect(to).toBeCloseTo(from * 2, 0);
  await undo.click();
  expect(hero.element().textContent).toContain("Chapter 2");
  expect(effects(button("Mark S01E02 watched").element())).not.toHaveLength(0);
  expect(effects(hero.element())).not.toHaveLength(0);
  const reverse = effects(progress.element()).at(0);
  if (reverse) reverse.currentTime = 0;
  expect(progress.element().getBoundingClientRect().width).toBeCloseTo(to, 0);
  finish();
  expect(progress.element().getBoundingClientRect().width).toBeCloseTo(from, 0);
});

it("avoids the finished mark on a held failure and background refresh", async () => {
  let reject!: (error: Error) => void;
  const hold = new Promise<void>((_, no) => {
    reject = no;
  });
  cleanup = mount(<Reader hold={hold} />);
  await hero.click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Saving S01E02…");
  const tick = button("Mark S01E02 unwatched");
  const glyph = tick.element().querySelector("svg");
  if (!glyph) throw Error("Missing watch check");
  expect(getComputedStyle(glyph).opacity).toBe("0");
  expect(progress.element().getAttribute("value")).toBe("1");
  expect(effects(document.body)).toHaveLength(0);
  reject(Error("Offline"));
  await expect.element(page.getByRole("alert")).toHaveTextContent("Offline");
  expect(hero.element().textContent).toContain("Chapter 2");
  expect(effects(document.body)).toHaveLength(0);
  await button("Refresh elsewhere").click();
  expect(hero.element().textContent).toContain("Chapter 3");
  expect(effects(document.body)).toHaveLength(0);
});

it("inks only changed rows on a bulk finish and brings the next title back on unwatch", async () => {
  cleanup = mount(<Reader />);
  await button("Mark all watched · Season 1").click();
  await expect.element(undo).toBeVisible();
  expect(effects(button("Mark S01E01 unwatched").element())).toHaveLength(0);
  expect(effects(button("Mark S01E02 unwatched").element())).not.toHaveLength(0);
  expect(effects(button("Mark S01E03 unwatched").element())).not.toHaveLength(0);
  expect(effects(page.getByRole("group", { name: "Rate this series" }).element())).not.toHaveLength(
    0,
  );
  await button("Mark S01E03 unwatched").click();
  expect(hero.element().textContent).toContain("Chapter 3");
  expect(effects(hero.element())).not.toHaveLength(0);
  expect(effects(button("Mark S01E03 watched").element())).not.toHaveLength(0);
});

it.each([320, 390])("keeps the new episode readable at double type on %i", async (width) => {
  await page.viewport(width, 844);
  const style = document.documentElement.style;
  const original = style.fontSize;
  style.fontSize = "200%";
  try {
    cleanup = mount(<Reader />);
    await document.fonts.ready;
    await hero.click();
    await expect.element(undo).toBeVisible();
    const title = hero.element().querySelector("strong");
    if (!title) throw Error("Expected episode title");
    expect(title.clientWidth).toBeGreaterThan(115);
    expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth);
    expect(hero.element().scrollWidth).toBeLessThanOrEqual(hero.element().clientWidth);
  } finally {
    style.fontSize = original;
  }
});

it("keeps all tap targets intact at the point of pressure", async () => {
  cleanup = mount(<Reader />);
  await hero.click();
  await expect.element(undo).toBeVisible();
  const tick = button("Mark S01E02 unwatched").element();
  for (const animation of effects(tick)) {
    animation.pause();
    animation.currentTime = 60;
  }
  expect(tick.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
  await undo.click();
  expect(hero.element().textContent).toContain("Chapter 2");
  expect(hero.element().querySelectorAll('[aria-hidden="true"] strong').length).toBe(1);
});

it.each(["hero", "guide", "last", "moved"])(
  "returns from Undo to the original control when available, %s",
  async (mode) => {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    cleanup = mount(<Reader initial={mode === "last" ? 2 : 1} undoHold={promise} />);
    const mark = mode === "guide" ? button("Mark S01E02 watched") : hero;
    mark.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(undo).toBeEnabled();
    undo.element().focus();
    await userEvent.keyboard("{Enter}");
    const elsewhere = button("Refresh elsewhere");
    if (mode === "moved") elsewhere.element().focus();
    resolve();
    await expect.element(page.getByText("Watch history restored")).toBeVisible();
    await expect.element(mode === "moved" ? elsewhere : mark, { timeout: 500 }).toHaveFocus();
  },
);
it("does not focus a different series when Undo outlives the original Show", async () => {
  function ReaderRoute() {
    const [id, setId] = useState(7);
    const [seen, setSeen] = useState(false);
    return (
      <>
        <ShowPage
          show={series("Night " + String(id), {
            tmdbId: id,
            episodes: [
              episode(1, { watched: true }),
              episode(2, { watched: id === 7 && seen }),
              episode(3),
            ],
          })}
          onChange={(action) => {
            if (action.kind === "restore") {
              setSeen(false);
              return Promise.resolve({ undo: { restored: 1, skipped: 0 } });
            }
            setSeen(true);
            return Promise.resolve({ undoToken: "saved" });
          }}
        />
        <button
          onClick={() => {
            setId(8);
          }}
        >
          Other show
        </button>
      </>
    );
  }
  cleanup = mount(<ReaderRoute />);
  hero.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(undo).toBeEnabled();
  await button("Other show").click();
  undo.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Watch history restored")).toBeVisible();
  expect(document.activeElement).not.toBe(hero.element());
});
