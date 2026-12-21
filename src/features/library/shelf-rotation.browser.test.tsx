import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished } from "vitest";
import { cdp, page } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount, series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

const shows = Array.from({ length: 96 }, (_, i) => {
  let suffix = "";
  if (i === 89) {
    suffix =
      " · The Last Passenger on the Midnight Express to the City Beneath the Mountains and Other Stories from the Far Shore";
  }
  // Keep this neighbor clipped when the touch reversal overshoots by 34px at 200%.
  if (i === 90) suffix = " · Night Train";
  const show = series("Radio " + String(i).padStart(3, "0") + suffix, { tmdbId: i + 1 });
  return {
    show,
    facts: showFacts(show, "2026-12-15"),
    spine: {
      watch: { id: i + 1, season: 1, episode: 2 },
      unwatch: { id: i + 101, season: 1, episode: 1 },
    },
  };
});
const actions = {
  save: () => Promise.reject(Error("Unexpected write")),
  restore: () => Promise.reject(Error("Unexpected Undo")),
};

function readable() {
  return [...document.querySelectorAll("[data-volume] h3")].filter((el) => {
    const box = el.getBoundingClientRect();
    return [box.top + 1, box.bottom - 1].every((y) =>
      el.contains(document.elementFromPoint(box.x + box.width / 2, y)),
    );
  });
}

async function mountShelf(size: string, books = shows) {
  await page.viewport(360, 800);
  const original = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = size;
  const cleanup = mount(
    <Shell path="/library" date="2026-12-15">
      <Library shows={books} actions={actions} />
    </Shell>,
  );
  const browser = cdp();
  onTestFinished(async () => {
    cleanup();
    document.documentElement.style.fontSize = original;
    window.scrollTo(0, 0);
    await browser.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  });
  await new Promise(requestAnimationFrame);
  await document.fonts.ready;
  return browser;
}

async function startTouch(browser: ReturnType<typeof cdp>, start: number) {
  const frame = window.frameElement?.getBoundingClientRect();
  const touch = (type: "touchStart" | "touchMove", at: number) =>
    browser.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: [
        {
          id: 1,
          x: (frame?.x ?? 0) + 95 * (frame ? frame.width / innerWidth : 1),
          y: (frame?.y ?? 0) + at * (frame ? frame.height / innerHeight : 1),
        },
      ],
    });
  await browser.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await touch("touchStart", start);
  // An assertion can interrupt the drag before rotation. A held CDP contact
  // blocks the next case even after touch emulation is disabled.
  let active = true;
  async function cancel() {
    if (!active) return;
    await browser.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    active = false;
  }
  onTestFinished(cancel);
  return { move: (at: number) => touch("touchMove", at), cancel };
}

it.each([
  ["Spines", "100%", "forward"],
  ["Spines", "200%", "forward"],
  ["Spines", "200%", "reversal"],
  ["Posters", "100%", "forward"],
] as const)(
  "keeps the new %s reading area when turning mid-scroll at %s after %s",
  async (layout, size, direction) => {
    const reverse = direction === "reversal";
    const browser = await mountShelf(size);
    const link = page.getByRole("link", { name: /^Watching Radio 060/ }).element();
    window.scrollBy({ top: link.getBoundingClientRect().top - 214, behavior: "instant" });
    await new Promise(requestAnimationFrame);
    if (layout === "Spines") {
      await page.getByRole("button", { name: "Spines" }).click();
      expect(link).toHaveAttribute("aria-current", "location");
      link.focus({ preventScroll: true });
    }
    window.scrollBy({ top: link.getBoundingClientRect().top - 214, behavior: "instant" });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const y = window.scrollY;
    const start = reverse ? 500 : 650;
    const { move, cancel } = await startTouch(browser, start);
    for (let at = start - 50; at >= (reverse ? 50 : 150); at -= 50) await move(at);
    await expect.poll(() => window.scrollY - y, { timeout: 900 }).toBeGreaterThan(400);
    await new Promise(requestAnimationFrame);
    if (reverse) {
      expect(readable().some((heading) => link.contains(heading))).toBe(false);
      for (let at = 100; at <= 700; at += 50) await move(at);
      await expect.poll(() => window.scrollY, { timeout: 900 }).toBeLessThan(y - 130);
      await new Promise(requestAnimationFrame);
    }
    const before = readable();
    expect(before.length).toBeGreaterThan(0);
    expect(before.some((heading) => link.contains(heading))).toBe(reverse);
    // The contact remains down, so Chromium has not yet emitted scrollend.
    await page.viewport(800, 360);
    await cancel();
    await expect
      .poll(
        () =>
          readable().some((heading) =>
            reverse ? link.contains(heading) : before.includes(heading),
          ),
        { timeout: 700 },
      )
      .toBe(true);
    if (layout === "Spines") {
      expect(link).toHaveFocus();
      expect(link).toHaveAttribute("aria-current", "location");
    } else expect(page.getByRole("link", { name: /^Resume at/ }).query()).toBeNull();
  },
);

it.each([
  ["100%", "stay"],
  ["200%", "stay"],
  ["100%", "scroll back to the last book"],
  ["100%", "nudge the shelf"],
  ["200%", "reverse twice"],
  ["200%", "reverse past the dock"],
  ["200%", "overshoot the return by 34px"],
] as const)(
  "respects the poster reading position across two turns at %s when readers %s",
  async (size, action) => {
    const browser = await mountShelf(size, shows.slice(0, 93));
    const last = page.getByRole("link", { name: /^Watching Radio 092/ }).element();
    last.scrollIntoView({ block: "end", behavior: "instant" });
    await new Promise(requestAnimationFrame);
    await page.getByRole("button", { name: "Spines" }).click();
    await page.getByRole("button", { name: "Posters" }).click();
    const bookmark = page.getByRole("link", { name: /^Resume at/ }).element().textContent;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    last.focus({ preventScroll: true });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    expect(readable().some((heading) => last.contains(heading))).toBe(true);
    const bottom = window.scrollY;
    const { move, cancel } = await startTouch(browser, 100);
    // A 550px drag can scroll only 485px or overshoot to 560px. Leave
    // room on both legs and keep the final touch at 650 for the dock.
    for (let at = 150; at <= 700; at += 50) await move(at);
    await expect.poll(() => bottom - window.scrollY, { timeout: 900 }).toBeGreaterThan(500);
    await new Promise(requestAnimationFrame);
    const crossDock =
      action === "reverse past the dock" || action === "overshoot the return by 34px";
    if (action === "reverse twice" || crossDock) {
      for (let at = 650; at >= 50; at -= 50) await move(at);
      await expect.poll(() => window.scrollY).toBe(bottom);
      for (let at = 100; at <= 650; at += 50) await move(at);
      // The compositor can still apply a final move after the drag crosses
      // 500px. Wait for a stable offset with contact down before aligning 091.
      let previous: number | undefined;
      await expect
        .poll(() => {
          const top = window.scrollY;
          const settled = top === previous && bottom - top > 500;
          previous = top;
          return settled;
        })
        .toBe(true);
      const short = page.getByRole("heading", { name: "Radio 091" }).element();
      const dock = page.getByRole("complementary").element();
      const gap = short.getBoundingClientRect().bottom - dock.getBoundingClientRect().top;
      window.scrollBy({ top: Math.round(gap) + 4, behavior: "instant" });
      await new Promise(requestAnimationFrame);
      await expect
        .poll(() => readable().map((heading) => heading.textContent), { timeout: 900 })
        .toEqual(["Radio 091"]);
    }
    if (crossDock) {
      // Pull the only readable title behind the tabs, then reveal it again.
      await move(667);
      await expect.poll(() => readable().length, { timeout: 900 }).toBe(0);
      await move(action === "reverse past the dock" ? 650 : 650 - 34);
      await expect
        .poll(() => readable().map((heading) => heading.textContent), { timeout: 900 })
        .toEqual(["Radio 091"]);
    }
    const before = readable();
    expect(before.length).toBeGreaterThan(0);
    expect(before.some((heading) => last.contains(heading))).toBe(false);
    await page.viewport(800, 360);
    await cancel();
    const overlap = () => readable().some((heading) => before.includes(heading));
    await expect.poll(overlap, { timeout: 700 }).toBe(true);
    const backToLast = action === "scroll back to the last book";
    if (action === "nudge the shelf") {
      window.scrollBy({ top: -1, behavior: "instant" });
      await new Promise(requestAnimationFrame);
      expect(overlap()).toBe(true);
      expect(readable().some((heading) => last.contains(heading))).toBe(false);
    }
    if (backToLast) {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      await new Promise(requestAnimationFrame);
      expect(readable().some((heading) => last.contains(heading))).toBe(true);
    }
    await page.viewport(360, 800);
    const retained = () =>
      backToLast ? readable().some((heading) => last.contains(heading)) : overlap();
    await expect.poll(retained, { timeout: 700 }).toBe(true);
    expect(last).toHaveFocus();
    expect(page.getByRole("link", { name: /^Resume at/ }).element().textContent).toBe(bookmark);
  },
);

it("keeps the readable spine when a sliver of a previous book returns after resizing", async () => {
  await mountShelf("200%", shows.slice(76));
  await page.viewport(800, 500);
  await page.getByRole("button", { name: "Spines" }).click();
  const previous = page.getByRole("link", { name: /^Watching Radio 080/ }).element();
  const tall = page.getByRole("heading", { name: /^Radio 089/ }).element();
  const toolbar = document.querySelector(".library-toolbar");
  if (!toolbar) throw Error("Missing Library toolbar");
  const titles = () => readable().map((heading) => heading.textContent);
  async function move(top: number) {
    window.scrollBy({ top, behavior: "instant" });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  }

  await move(previous.getBoundingClientRect().top - 230);
  await page.viewport(800, 400);
  await new Promise(requestAnimationFrame);
  expect(titles()).toEqual(["Radio 080"]);

  // Pass through a clipped title and reverse until only 2px of 080 remain.
  const edge = toolbar.getBoundingClientRect().bottom;
  await move(tall.getBoundingClientRect().top - edge + 8);
  expect(titles()).toEqual([]);
  await move(previous.getBoundingClientRect().bottom - edge - 2);
  expect(titles()).toEqual(["Radio 081"]);
  await page.viewport(800, 360);
  await new Promise(requestAnimationFrame);
  await expect.poll(titles, { timeout: 700 }).toContain("Radio 081");
});

it.each(["visible", "nudge", "offscreen", "scroll into landscape", "scroll into portrait"])(
  "respects the bookmarked spine position when its parent renders during rotation · %s",
  async (position) => {
    const portrait = position === "scroll into portrait";
    await page.viewport(390, 844);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    function render() {
      flushSync(() => {
        root.render(
          <Shell path="/library" date="2026-12-15">
            <Library shows={shows} />
          </Shell>,
        );
      });
    }
    const frame = window.frameElement?.closest("iframe");
    if (!frame) throw Error("Expected browser viewport");
    const style = frame.style.cssText;
    onTestFinished(() => {
      frame.style.cssText = style;
      root.unmount();
      host.remove();
      window.scrollTo(0, 0);
    });
    render();
    await document.fonts.ready;
    const link = page.getByRole("link", { name: /^Watching Radio 064/ }).element();
    link.scrollIntoView({ block: "center", behavior: "instant" });
    await page.getByRole("button", { name: "Spines" }).click();
    expect(link).toHaveAttribute("aria-current", "location");
    link.focus({ preventScroll: true });
    window.scrollBy(0, link.getBoundingClientRect().top - 225);
    await new Promise(requestAnimationFrame);
    const visible = () => readable().some((title) => link.contains(title));
    expect(visible()).toBe(true);
    if (portrait) {
      await page.viewport(568, 320);
      await new Promise(requestAnimationFrame);
      expect(visible()).toBe(true);
    }
    if (position === "offscreen") {
      window.scrollBy(0, 1500);
      await new Promise(requestAnimationFrame);
      expect(link.getBoundingClientRect().bottom).toBeLessThan(0);
    }

    // Apply a real viewport resize and commit the parent in the same task,
    // before Chromium delivers resize or ResizeObserver callbacks.
    const resized = new Promise<Event>((resolve) => {
      window.addEventListener("resize", resolve, { once: true });
    });
    const [width, height] = portrait ? [390, 844] : [568, 320];
    frame.style.width = String(width) + "px";
    frame.style.height = String(height) + "px";
    expect([innerWidth, innerHeight]).toEqual([width, height]);
    render();
    if (position === "nudge") window.scrollBy(0, 1);
    if (position.startsWith("scroll")) {
      window.scrollBy(0, 1500);
      expect(link.getBoundingClientRect().bottom).toBeLessThan(0);
    }
    await resized;
    await new Promise(requestAnimationFrame);
    expect(link).toHaveFocus();
    if (position === "visible" || position === "nudge") expect(visible()).toBe(true);
    else expect(link.getBoundingClientRect().bottom).toBeLessThan(0);
  },
);
