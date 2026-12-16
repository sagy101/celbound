import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { mount } from "../show/components/catalog-fixture";
import { Story } from "./Story";
import "../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
});

function openStory() {
  const turn = vi.fn();
  const previous = { id: "left", title: "Moon", stock: "pink" };
  const next = { id: "right", title: "Sun", stock: "cyan" };
  cleanup = mount(
    <Story
      id={42}
      title="Rain"
      poster={null}
      close={vi.fn()}
      guide={{ index: 1, total: 3, turn, previous, next }}
    >
      <button>Plan series</button>
    </Story>,
  );
  const plate = document.querySelector(".story-plate");
  const curl = plate?.querySelector(".story-curl");
  if (!plate || !curl) throw Error("Missing artwork");
  const touch = (type: string, clientX: number) => {
    const point = new Touch({ target: plate, identifier: 1, clientX, clientY: 100 });
    plate.dispatchEvent(
      new TouchEvent(type, {
        bubbles: true,
        touches: type === "touchend" || type === "touchcancel" ? [] : [point],
        changedTouches: [point],
      }),
    );
  };
  return { turn, touch, curl, plate };
}

it.each(["blur", "visibilitychange", "pagehide"])(
  "cancels an interrupted turn on %s and accepts the next pull",
  async (event) => {
    await page.viewport(360, 800);
    const { touch, turn } = openStory();
    touch("touchstart", 232);
    touch("touchmove", 140);
    (event === "visibilitychange" ? document : window).dispatchEvent(new Event(event));
    touch("touchend", 140);
    expect(turn).not.toHaveBeenCalled();
    touch("touchstart", 232);
    touch("touchmove", 140);
    touch("touchend", 140);
    expect(turn.mock.calls).toEqual([[2, false]]);
  },
);

it.each(["before", "after"])(
  "cancels a turn when a second finger touches outside the plate %s the pull",
  async (when) => {
    await page.viewport(360, 800);
    const { touch, turn, plate } = openStory();
    const outside = plate.closest("dialog");
    if (!outside) throw Error("Missing preview");
    touch("touchstart", 232);
    if (when === "after") touch("touchmove", 96);
    const first = new Touch({ target: plate, identifier: 1, clientX: when === "after" ? 96 : 232 });
    const second = new Touch({ target: outside, identifier: 2, clientX: 180, clientY: 420 });
    // Both events target the second finger's original element, outside StoryPlate.
    outside.dispatchEvent(
      new TouchEvent("touchstart", {
        bubbles: true,
        touches: [first, second],
        changedTouches: [second],
      }),
    );
    outside.dispatchEvent(
      new TouchEvent("touchend", { bubbles: true, touches: [first], changedTouches: [second] }),
    );
    if (when === "before") touch("touchmove", 96);
    touch("touchend", 96);
    expect(turn).not.toHaveBeenCalled();
    touch("touchstart", 232);
    touch("touchmove", 96);
    touch("touchend", 96);
    expect(turn).toHaveBeenCalledExactlyOnceWith(2, false);
  },
);

it.each([1, -1])("rolls a cancelled sheet back toward its own edge · %i", async (direction) => {
  await page.viewport(360, 800);
  const { touch, turn, curl } = openStory();
  const fold = () => new DOMMatrix(getComputedStyle(curl, "::before").transform).m41;
  const edge = () => new DOMMatrix(getComputedStyle(curl).transform).m11;
  touch("touchstart", 180);
  touch("touchmove", 180 - direction * 90);
  const extended = fold();
  touch("touchmove", 180 - direction * 55);
  expect(fold() - extended).toBeCloseTo(35, 0);
  expect(edge()).toBe(direction);
  const released = fold();
  touch("touchcancel", 180 - direction * 55);
  const rolls = curl.getAnimations({ subtree: true });
  expect(rolls.length).toBeGreaterThan(0);
  for (const animation of rolls) {
    animation.pause();
    animation.currentTime = Number(animation.effect?.getComputedTiming().activeDuration) / 2;
  }
  expect(edge()).toBe(direction);
  expect(fold()).toBeGreaterThan(released);
  expect(fold()).toBeLessThanOrEqual(curl.clientWidth + 1);
  for (const animation of rolls) animation.finish();
  expect(getComputedStyle(curl, "::before").opacity).toBe("0");
  expect(turn).not.toHaveBeenCalled();
});

it("identifies the approaching binding without movement under reduced motion", async () => {
  await page.viewport(360, 800);
  const browser = cdp();
  const { touch, curl, turn } = openStory();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    const arrows = () =>
      Array.from(
        document.querySelectorAll(".story-binding b"),
        (node) => getComputedStyle(node).backgroundColor,
      );
    const previous = page.getByRole("button", { name: "Previous story" });
    const next = page.getByRole("button", { name: "Next story" });
    // A pointer can remain on the other binding when the reader uses Tab.
    const left = document.querySelector(".story-binding[data-side=previous]");
    if (!left) throw Error("Missing previous binding");
    await userEvent.hover(left);
    const hovered = arrows();
    expect(hovered[0]).not.toBe(hovered[1]);
    previous.element().focus();
    await userEvent.tab();
    await expect.element(next).toHaveFocus();
    const original = arrows();
    expect(original).toEqual(hovered.toReversed());
    for (const distance of [55, -55]) {
      touch("touchstart", 180);
      touch("touchmove", 180 + distance);
      const [approaching, other] = distance > 0 ? arrows() : arrows().toReversed();
      expect(original).not.toContain(approaching);
      expect(other).toBe(original[0]);
      touch("touchend", 180 + distance);
      expect(arrows()).toEqual(original);
      await expect.element(next).toHaveFocus();
    }
    expect(curl.getAnimations({ subtree: true })).toHaveLength(0);
    expect(turn).not.toHaveBeenCalled();
  } finally {
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it.each([1, -1])("bows the page and lifts its shadow with the pull · %i", async (direction) => {
  await page.viewport(360, 800);
  const { touch, turn, curl } = openStory();
  const start = direction === 1 ? 286 : 74;
  touch("touchstart", start);
  const lift = (distance: number) => {
    touch("touchmove", start - direction * distance);
    const sheet = getComputedStyle(curl, "::before");
    return { bow: parseFloat(sheet.borderTopLeftRadius), shadow: sheet.boxShadow };
  };
  const shallow = lift(42);
  const deep = lift(171);
  expect(deep.bow).toBeGreaterThan(shallow.bow);
  expect(deep.shadow).not.toBe(shallow.shadow);
  expect(lift(42)).toEqual(shallow);
  touch("touchend", start - direction * 42);
  expect(turn).not.toHaveBeenCalled();
});

it.each([1, -1])("keeps a long fold under the finger through reversal · %i", async (direction) => {
  await page.viewport(360, 800);
  const { touch, turn, curl } = openStory();
  const start = direction === 1 ? 286 : 74;
  touch("touchstart", start);
  for (const travel of [75, 110, 145, 185, 156, 112, 41]) {
    touch("touchmove", start - direction * travel);
    const sheet = new DOMMatrix(getComputedStyle(curl, "::before").transform);
    expect(curl.clientWidth - sheet.m41).toBeCloseTo(travel, 0);
    const spines = Array.from(document.querySelectorAll(".story-binding"), (el) =>
      el.getBoundingClientRect(),
    );
    expect(spines[0]?.right).toBeLessThan(spines[1]?.left ?? 0);
  }
  touch("touchend", start - direction * 41);
  expect(turn).not.toHaveBeenCalled();
});

it.each([
  [360, 800, null],
  [800, 360, "data:image/png;base64,AAAA"],
  [768, 1024, null],
  [1440, 900, null],
] as const)(
  "prints a jacket between the bindings when art is missing at %i × %i",
  async (width, height, poster) => {
    await page.viewport(width, height);
    cleanup = mount(
      <Story
        id={42}
        title="Rain"
        poster={poster}
        close={vi.fn()}
        guide={{
          index: 1,
          total: 3,
          turn: vi.fn(),
          previous: { id: "left", title: "Moon", stock: "pink" },
          next: { id: "right", title: "Sun", stock: "cyan" },
        }}
      >
        <button>Plan series</button>
      </Story>,
    );
    await expect
      .poll(() => document.querySelector(".story-plate > svg"), { timeout: 450 })
      .not.toBeNull();
    const art = document.querySelector(".story-plate > svg");
    const [left, right] = document.querySelectorAll(".story-binding");
    if (!art || !left || !right) throw Error("Missing cover or bindings");
    await Promise.allSettled(art.parentElement?.getAnimations().map((a) => a.finished) ?? []);
    const box = art.getBoundingClientRect();
    expect(box.height).toBeGreaterThan(100);
    expect(box.left).toBeGreaterThan(left.getBoundingClientRect().right);
    expect(box.right).toBeLessThan(right.getBoundingClientRect().left);
    await expect
      .element(page.getByRole("button", { name: "Next story" }))
      .toHaveAccessibleDescription(/Sun/);
  },
);
