import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page } from "vitest/browser";
import { episode, mount, series } from "./catalog-fixture";
import { ShowPage } from "./ShowPage";
import type { VoteResult } from "../types";
import "../../../ui/tokens.css";

const completed = series("Sunday Papers", {
  status: "completed",
  episodes: [episode(1, { watched: true })],
});
const up = { choice: "up", revision: 1 } as const;
const control = (name: string | RegExp) => page.getByRole("button", { name }).element();
const ongoing = (target: Element) => target.getAnimations({ subtree: true });
let unmount: () => void;
afterEach(() => {
  unmount();
});

it("never stamps a restored or conflicting vote as a new save", async () => {
  const save = vi.fn().mockResolvedValue({ vote: { choice: "down", revision: 2 }, conflict: true });
  unmount = mount(<ShowPage show={completed} onChange={vi.fn()} finish={{ vote: up, save }} />);
  expect.soft(ongoing(control("More like this"))).toHaveLength(0);
  await page.getByRole("button", { name: "Less like this" }).click();
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("Vote changed in another tab. Showing the latest choice.");
  expect(ongoing(control("Less like this"))).toHaveLength(0);
});
it.each([
  ["More like this", "up"],
  ["Less like this", "down"],
] as const)("lifts a saved thumb only after confirmation through %s", async (name, choice) => {
  let release!: (result: VoteResult) => void;
  const save = () =>
    new Promise<VoteResult>((done) => {
      release = done;
    });
  unmount = mount(
    <ShowPage show={completed} onChange={vi.fn()} finish={{ vote: { ...up, choice }, save }} />,
  );
  const group = page.getByRole("group", { name: "Rate this series" }).element();
  const initialHeight = group.getBoundingClientRect().height;
  const thumb = control(name);
  const trigger = page.getByRole("button", { name });
  await trigger.click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Clearing vote…");
  expect.soft(trigger.element().getAttribute("aria-busy")).toBe("true");
  expect(thumb.getAttribute("aria-pressed")).toBe("true");
  expect(ongoing(thumb)).toHaveLength(0);
  release({ vote: { choice: null, revision: 2 }, conflict: false });
  await expect.element(page.getByRole("status")).toHaveTextContent("Vote cleared");
  expect.soft(group.getBoundingClientRect().height).toBe(initialHeight);

  expect(thumb.getAttribute("aria-pressed")).toBe("false");
  expect(ongoing(thumb).length).toBeGreaterThan(0);
  expect(ongoing(control(choice === "up" ? "Less like this" : "More like this"))).toHaveLength(0);
  const [lift] = ongoing(thumb);
  if (!lift) throw Error("Missing stamp lift");
  lift.pause();
  lift.currentTime = Number(lift.effect?.getTiming().duration) * 0.5;
  const stamp = thumb.querySelector("svg");
  if (!stamp) throw Error("Missing vote stamp");
  const center = (el: Element) =>
    el.getBoundingClientRect().y + el.getBoundingClientRect().height / 2;
  expect(center(thumb) - center(stamp)).toBeGreaterThan(8);
  await expect.element(trigger).toHaveFocus();
});

it("inks a new choice, then retires its confirmation on a later revision", async () => {
  const save = vi
    .fn()
    .mockResolvedValue({ vote: { choice: "down", revision: 2 }, conflict: false });
  function Reader() {
    const [revision, setRevision] = useState(1);
    return (
      <>
        <button
          onClick={() => {
            setRevision(3);
          }}
        >
          Refresh
        </button>
        <ShowPage
          show={completed}
          onChange={vi.fn()}
          finish={{ vote: { ...up, revision }, save }}
        />
      </>
    );
  }
  unmount = mount(<Reader />);
  await page.getByRole("button", { name: "Less like this" }).click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Vote saved for Discover");
  expect(ongoing(control("Less like this")).length).toBeGreaterThan(0);
  expect(ongoing(control("More like this")).length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  expect(control("More like this").getAttribute("aria-pressed")).toBe("true");
  expect.soft(ongoing(control("More like this"))).toHaveLength(0);
  expect(page.getByRole("status").element().textContent).toContain("Vote changed in another tab");
});

function ink(button: Element) {
  const style = getComputedStyle(button);
  return [style.color, style.backgroundColor];
}
function checkSelection(button: Element) {
  const effects = ongoing(button);
  expect.soft(effects.length).toBeGreaterThan(0);
  for (const effect of effects) {
    effect.pause();
    effect.currentTime = 60;
  }
  const mid = ink(button);
  effects.forEach((effect) => {
    effect.finish();
  });
  expect.soft(mid).toEqual(ink(button));
}

it("opens and closes the selected season without fading the ink through its paper colour", async () => {
  unmount = mount(<ShowPage show={series("Summer")} onChange={vi.fn()} />);
  const one = control(/^Season 1 /);
  const specials = control(/^Specials /);
  await page.getByRole("button", { name: /^Specials / }).click();
  expect(specials.getAttribute("aria-expanded")).toBe("true");
  checkSelection(specials);
  checkSelection(one);
  await page.getByRole("button", { name: /^Specials / }).click();
  expect(specials.getAttribute("aria-expanded")).toBe("false");
  checkSelection(specials);
});

it("transfers the status marker only after the saved show changes", async () => {
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  function Reader() {
    const [paused, setPaused] = useState(false);
    return (
      <ShowPage
        show={series("Summer", { manualStatus: paused ? "paused" : null })}
        onChange={async (action) => {
          await gate;
          if (action.kind === "status") setPaused(action.status === "paused");
          return undefined;
        }}
      />
    );
  }
  unmount = mount(
    <main className="issue">
      <Reader />
    </main>,
  );
  // The status above the title is a caption. Only the controls below change it.
  const caption = page.getByText("Watching", { exact: true }).element();
  expect(caption.closest("a,button")).toBeNull();
  const ink = getComputedStyle(caption);
  expect(ink.textDecorationLine).not.toContain("underline");
  expect(ink.borderBottomWidth).toBe(ink.borderTopWidth);
  const paused = control("Paused"),
    auto = control("Automatic");
  await page.getByRole("button", { name: "Paused" }).click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Setting status to paused…");
  expect(ongoing(paused)).toHaveLength(0);
  expect(auto.getAttribute("aria-pressed")).toBe("true");
  release();
  await expect.element(page.getByRole("status")).toHaveTextContent("Tracking status updated");
  expect(paused.getAttribute("aria-pressed")).toBe("true");
  checkSelection(paused);
  checkSelection(auto);
  await page.getByRole("button", { name: "Automatic" }).click();
  expect(auto.getAttribute("aria-pressed")).toBe("true");
  checkSelection(auto);
});

it("keeps the selected season and cleared vote still under reduced motion without a delayed stamp", async () => {
  const save = vi.fn().mockResolvedValue({ vote: { choice: null, revision: 2 }, conflict: false });
  unmount = mount(<ShowPage show={completed} onChange={vi.fn()} finish={{ vote: up, save }} />);
  const browser = cdp();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
    await page.getByRole("button", { name: "More like this" }).click();
    await expect.element(page.getByRole("status")).toHaveTextContent("Vote cleared");
    expect(ongoing(control("More like this"))).toHaveLength(0);
    await page.getByRole("button", { name: /^Season 1 / }).click();
    expect(ongoing(control(/^Season 1 /))).toHaveLength(0);
  } finally {
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
  expect(ongoing(control("More like this"))).toHaveLength(0);
});
