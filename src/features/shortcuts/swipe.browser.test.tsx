import { swipeAtScale, zoomGestures } from "../../tests/swipe-zoom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cdp, page } from "vitest/browser";
import { mount } from "../show/components/catalog-fixture";
import { Shell } from "../../ui/shell";
import { enableSwipes } from "./swipe";
import { turnPage } from "./chapter-motion";
import "../../ui/tokens.css";

let cleanup: () => void;
const go = vi.fn<(path: string) => void>();
beforeEach(async () => {
  await page.viewport(390, 844);
  const current = location.href;
  history.replaceState(history.state, "", "/library");
  go.mockClear();
  const unmount = mount(
    <Shell path="/library" date="2026-12-14">
      <section>
        <button>Watch</button>
        <input aria-label="Filter" />
        <div className="key-visual">Volume</div>
        <div className="episode-rail">Queue</div>
        <div data-no-swipe>Player</div>
        <dialog aria-label="Help" />
      </section>
    </Shell>,
  );
  const stop = enableSwipes(go);
  cleanup = () => {
    stop();
    unmount();
    history.replaceState(history.state, "", current);
  };
});
afterEach(() => {
  cleanup();
});

function surface(selector: string) {
  const element = document.querySelector(selector);
  if (!element) throw Error("Missing " + selector);
  return element;
}
function dispatch(type: string, x: number, y = 150, selector = "main > section") {
  const target = surface(selector);
  const finger = new Touch({ target, identifier: 7, clientX: x, clientY: y });
  const event = new TouchEvent(type, {
    bubbles: true,
    cancelable: true,
    touches: type === "touchend" ? [] : [finger],
    changedTouches: [finger],
  });
  expect(target.dispatchEvent(event)).toBe(true);
}

function showChapter(path: string) {
  history.replaceState(history.state, "", path);
  surface(".mast nav [aria-current=page]").removeAttribute("aria-current");
  surface('.mast nav a[href="' + path + '"]').setAttribute("aria-current", "page");
}

it("only commits horizontal intent on release and never wraps", () => {
  dispatch("touchstart", 280);
  dispatch("touchmove", 120);
  expect(go).not.toHaveBeenCalled();
  dispatch("touchend", 120);
  expect(go).toHaveBeenCalledExactlyOnceWith("/discover");
  showChapter("/discover");
  dispatch("touchstart", 84);
  dispatch("touchmove", 184);
  dispatch("touchend", 184);
  expect(go).toHaveBeenLastCalledWith("/library");
  showChapter("/calendar");
  dispatch("touchstart", 290);
  dispatch("touchmove", 95);
  dispatch("touchend", 95);
  expect(go).toHaveBeenCalledTimes(2);
});
it.each([
  [300, 60],
  [400, 76],
  [700, 110],
])(
  "reserves browser edges and turns at the chapter distance on a %ipx screen",
  async (width, distance) => {
    await page.viewport(width, 844);
    function pull(from: number, dx: number, dy = 0) {
      dispatch("touchstart", from);
      dispatch("touchmove", from + dx);
      dispatch("touchend", from + dx, 150 + dy);
    }
    pull(31, distance);
    pull(width - 31, -distance);
    pull(32, distance - 1);
    pull(width - 32, -120, 80);
    expect(go).not.toHaveBeenCalled();
    pull(32, distance);
    pull(width - 32, -distance);
    expect(go.mock.calls).toEqual([["/"], ["/discover"]]);
  },
);

it("leaves nested controls, book, rail, modal and custom media surfaces alone", () => {
  for (const selector of [
    "main button",
    "main input",
    ".key-visual",
    ".episode-rail",
    "[data-no-swipe]",
  ]) {
    dispatch("touchstart", 260, 110, selector);
    dispatch("touchmove", 110, 110, selector);
    dispatch("touchend", 110, 110, selector);
  }
  document.querySelector("dialog")?.showModal();
  dispatch("touchstart", 280);
  dispatch("touchmove", 60);
  dispatch("touchend", 60);
  expect(go).not.toHaveBeenCalled();
});
it("abandons a turn after cancellation, interruption or an ambiguous drag", () => {
  for (const reason of [
    "touchcancel",
    "blur",
    "vertical",
    "reverse",
    "short",
    "edge",
    "new route",
  ]) {
    dispatch("touchstart", reason === "edge" ? 380 : 254);
    dispatch("touchmove", 250);
    dispatch("touchmove", 115, reason === "vertical" ? 300 : 151);
    if (reason === "touchcancel") dispatch("touchcancel", 115);
    if (reason === "blur") window.dispatchEvent(new Event("blur"));
    if (reason === "reverse") dispatch("touchmove", 290);
    if (reason === "new route") history.replaceState(history.state, "", "/search");
    dispatch("touchend", reason === "short" ? 230 : 110);
  }
  expect(go).not.toHaveBeenCalled();
});
it("reveals the next chapter from the opposite edge on return and leaves non-tab routes alone", () => {
  const title = surface(".appbar > div");
  const x = title.getBoundingClientRect().x;
  const watch = page.getByRole("button", { name: "Watch" }).element();
  const initial = watch.getBoundingClientRect().x;
  turnPage("/", "/library");
  expect(watch.getBoundingClientRect().x).toBe(initial);
  expect(title.getBoundingClientRect().x).toBeGreaterThan(x);
  turnPage("/library", "/");
  expect(watch.getBoundingClientRect().x).toBe(initial);
  expect(title.getBoundingClientRect().x).toBeLessThan(x);
  for (const animation of title.getAnimations()) animation.finish();
  turnPage("/", "/search");
  expect(title.getBoundingClientRect().x).toBe(x);
});

function paperWidth(tab: Element) {
  const style = getComputedStyle(tab, "::after");
  return style.content === "none" ? 0 : parseFloat(style.width);
}
it.each([1, -1])(
  "the printed edge tracks every outward and return move before release, direction %i",
  (direction) => {
    const target = surface(
      direction > 0 ? '.mast a[href="/"]' + "[data-stock]" : '.mast a[href="/discover"]',
    );
    const start = 180;
    const move = (distance: number) => {
      dispatch("touchmove", start + distance * direction, 42, ".appbar h1");
      expect(go).not.toHaveBeenCalled();
      return paperWidth(target);
    };
    dispatch("touchstart", start, 42, ".appbar h1");
    const small = move(12),
      halfway = move(46),
      over = move(77),
      far = move(145);
    expect(small).toBeGreaterThan(0);
    expect(halfway).toBeGreaterThan(small);
    expect(over).toBeGreaterThan(halfway);
    expect(far).toBeGreaterThan(over);
    expect(move(46)).toBeCloseTo(halfway, 1);
    expect(move(4)).toBeLessThan(small);
    dispatch("touchend", start + 4 * direction, 42, ".appbar h1");
    expect(go).not.toHaveBeenCalled();
  },
);

it("moves the heading and sheet with a new pull before the previous one settles", () => {
  const heading = surface(".appbar h1");
  const sheet = surface("main > section");
  const ink = sheet.animate([{ opacity: 0.9 }, { opacity: 1 }], { duration: 1000 });
  const titleX = heading.getBoundingClientRect().x;
  const sheetX = sheet.getBoundingClientRect().x;
  dispatch("touchstart", 250);
  dispatch("touchmove", 192);
  dispatch("touchend", 192);
  // Start the opposite pull in the same frame, before the short turn can finish returning.
  dispatch("touchstart", 90);
  dispatch("touchmove", 250);
  expect.soft(heading.getBoundingClientRect().x).toBeGreaterThan(titleX);
  expect.soft(sheet.getBoundingClientRect().x).toBeGreaterThan(sheetX);
  expect(go).not.toHaveBeenCalled();
  dispatch("touchend", 250);
  expect(go).toHaveBeenCalledExactlyOnceWith("/");
  expect(ink.playState).toBe("running");
  ink.cancel();
});

it("ignores a pixel of opposite jitter before a deliberate turn", () => {
  dispatch("touchstart", 180);
  dispatch("touchmove", 181);
  dispatch("touchmove", 98);
  dispatch("touchend", 98);
  expect(go).toHaveBeenCalledExactlyOnceWith("/discover");
  expect(document.querySelector("[data-approaching]")).toBeNull();
});

it("keeps the pulled page above both rows of enlarged chapters until a tab hides", async () => {
  await page.viewport(320, 680);
  const previous = document.documentElement.style.fontSize;
  try {
    document.documentElement.style.fontSize = "200%";
    await document.fonts.ready;
    const nav = surface(".mast nav");
    const target = surface('.mast a[href="/discover"]');
    dispatch("touchstart", 260);
    dispatch("touchmove", 120);
    const paper = getComputedStyle(target, "::after");
    expect(paperWidth(target)).toBeGreaterThan(0);
    expect(parseFloat(paper.top) + parseFloat(paper.height)).toBeLessThan(
      nav.getBoundingClientRect().top,
    );
    expect(nav.querySelector(".chapter-bookmark")?.closest("a")?.pathname).toBe("/library");
    document.dispatchEvent(new Event("visibilitychange"));
    dispatch("touchend", 120);
    expect(go).not.toHaveBeenCalled();
    expect(target.hasAttribute("data-approaching")).toBe(false);
  } finally {
    document.documentElement.style.fontSize = previous;
  }
});

it("cannot turn past a chapter that has not appeared yet", () => {
  // The router has accepted a tab request but the old chapter is still visible.
  history.replaceState(history.state, "", "/discover");
  dispatch("touchstart", 280);
  dispatch("touchmove", 120);
  const target = document.querySelector("[data-approaching]");
  dispatch("touchend", 120);
  expect(go).not.toHaveBeenCalled();
  expect(target).toBeNull();
});

it.each(["chapter", "dialog"])(
  "retires the held page when a %s interrupts it, even after returning",
  async (interrupt) => {
    function pull(type: string, x: number) {
      dispatch(type, x, 42, ".appbar");
    }
    pull("touchstart", 260);
    pull("touchmove", 120);
    const incoming = surface(".mast nav [data-approaching]");
    const dialog = surface("dialog");
    if (!(dialog instanceof HTMLDialogElement)) throw Error("Missing dialog");
    if (interrupt === "chapter") showChapter("/calendar");
    else dialog.showModal();
    await new Promise(requestAnimationFrame);
    const retired = !incoming.hasAttribute("data-approaching");
    if (interrupt === "chapter") showChapter("/library");
    else dialog.close();
    await new Promise(requestAnimationFrame);
    pull("touchmove", 95);
    pull("touchend", 95);
    expect(go).not.toHaveBeenCalled();
    expect(retired).toBe(true);
    pull("touchstart", 260);
    pull("touchmove", 120);
    pull("touchend", 120);
    expect(go).toHaveBeenCalledExactlyOnceWith("/discover");
  },
);

it("ignores browser bar resizes but abandons a turn on rotation", async () => {
  dispatch("touchstart", 250);
  dispatch("touchmove", 100);
  await page.viewport(390, 770);
  dispatch("touchend", 100);
  expect(go).toHaveBeenCalledExactlyOnceWith("/discover");
  go.mockClear();
  dispatch("touchstart", 250);
  dispatch("touchmove", 80);
  await page.viewport(844, 390);
  dispatch("touchend", 80);
  expect(go).not.toHaveBeenCalled();
});

it("closes a partial turn when the loading pane under the finger is replaced", async () => {
  const panel = surface("main > section");
  const next = surface('.mast a[href="/discover"]');
  const heading = surface(".appbar h1");
  const resting = heading.getBoundingClientRect().left;
  dispatch("touchstart", 260);
  dispatch("touchmove", 110);
  expect(paperWidth(next)).toBeGreaterThan(0);

  // The browser delivers the last touch event to the old, detached panel.
  panel.replaceWith(document.createElement("section"));
  panel.dispatchEvent(new TouchEvent("touchend", { bubbles: true }));
  await expect
    .poll(() => [paperWidth(next), heading.getBoundingClientRect().left], { timeout: 800 })
    .toEqual([0, resting]);
  expect(go).not.toHaveBeenCalled();

  dispatch("touchstart", 260);
  dispatch("touchmove", 110);
  // Updating content inside the same surface leaves the new gesture intact.
  surface("main > section").append("New arrivals");
  await new Promise(requestAnimationFrame);
  dispatch("touchend", 110);
  expect(go).toHaveBeenCalledExactlyOnceWith("/discover");
});

it.each([
  [360, 800, 100],
  [360, 800, 200],
  [320, 480, 200],
])(
  "keeps the turning paper below the visible header at %i × %i with text at %i percent",
  async (width, height, text) => {
    await page.viewport(width, height);
    const root = document.documentElement,
      previous = root.style.fontSize;
    const header = surface(".appbar");
    const probe = document.createElement("style");
    // Both layers normally pass clicks through even when they paint over Search.
    probe.textContent = ".mast nav a::after,.mast nav a span::after{pointer-events:auto!important}";
    document.head.append(probe);
    try {
      root.style.fontSize = String(text) + "%";
      surface("main").setAttribute("style", "min-height:200vh");
      await document.fonts.ready;
      const full = header.getBoundingClientRect().bottom;
      for (const y of [0, 34, Math.ceil(full)]) {
        window.scrollTo(0, y);
        for (const direction of [-1, 1]) {
          const start = direction < 0 ? 240 : 80;
          dispatch("touchstart", start);
          dispatch("touchmove", start + direction * 174);
          const tab = surface(".mast nav [data-approaching]");
          const edge = direction < 0 ? width - 6 : 6;
          const bottom = header.getBoundingClientRect().bottom;
          const top = parseFloat(getComputedStyle(tab, "::after").top);
          expect(paperWidth(tab)).toBeGreaterThan(0);
          for (let line = 1; line < bottom; line += 4) {
            expect(
              tab.contains(document.elementFromPoint(edge, line)),
              "Header at y=" + String(line),
            ).toBe(false);
          }
          expect(top).toBeCloseTo(Math.max(innerHeight * 0.02, full - y), 0);
          dispatch("touchcancel", start);
        }
      }
      expect(go).not.toHaveBeenCalled();
    } finally {
      probe.remove();
      root.style.fontSize = previous;
      window.scrollTo(0, 0);
    }
  },
);

it("keeps a reduced motion reversal still without scanning animations on every move", async () => {
  const browser = cdp();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  const sheet = surface("main > section");
  const start = sheet.getBoundingClientRect().x;
  const reads = vi.spyOn(sheet, "getAnimations");
  try {
    dispatch("touchstart", 280);
    for (let x = 266; x > 88; x -= 2) dispatch("touchmove", x);
    const incoming = surface('.mast nav a[href="/discover"]');
    expect(incoming).toHaveAttribute("data-approaching");
    for (let x = 88; x <= 266; x += 2) dispatch("touchmove", x);
    expect(sheet.getBoundingClientRect().x).toBe(start);
    expect(paperWidth(incoming)).toBe(0);
    dispatch("touchend", 266);
    expect(incoming).not.toHaveAttribute("data-approaching");
    expect(go).not.toHaveBeenCalled();
    expect(reads.mock.calls.length).toBeLessThanOrEqual(1);
  } finally {
    reads.mockRestore();
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it("keeps a reduced motion swipe still while changing chapters on release", async () => {
  const browser = cdp();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    const heading = surface(".appbar h1");
    const start = heading.getBoundingClientRect().left;
    dispatch("touchstart", 240);
    dispatch("touchmove", 66);
    const incoming = surface(".mast nav [data-approaching]");
    expect(paperWidth(incoming)).toBe(0);
    expect(heading.getBoundingClientRect().left).toBe(start);
    expect(go).not.toHaveBeenCalled();
    dispatch("touchend", 66);
    expect(go).toHaveBeenCalledExactlyOnceWith("/discover");
  } finally {
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it.each(zoomGestures)("respects $name on a chapter swipe", (gesture) => {
  swipeAtScale(surface("main > section"), 280, 120, 150, gesture);
  if (gesture.allowed) expect(go).toHaveBeenCalledExactlyOnceWith("/discover");
  else expect(go).not.toHaveBeenCalled();
});

it.each(["move", "release"])(
  "clears the fold on %s when Save Data starts during a header swipe",
  async (step) => {
    const browser = cdp();
    const title = surface(".appbar h1");
    const start = title.getBoundingClientRect().x;
    const incoming = surface('.mast nav a[href="/discover"]');
    dispatch("touchstart", 260, 42, ".appbar h1");
    dispatch("touchmove", 160, 42, ".appbar h1");
    expect(paperWidth(incoming)).toBeGreaterThan(0);
    expect(title.getBoundingClientRect().x).toBeLessThan(start);
    try {
      await browser.send("Emulation.setDataSaverOverride", { dataSaverEnabled: true });
      if (step === "move") {
        dispatch("touchmove", 115, 42, ".appbar h1");
        expect.soft(paperWidth(incoming)).toBe(0);
        expect.soft(title.getBoundingClientRect().x).toBe(start);
        expect(incoming).toHaveAttribute("data-approaching");
        expect(go).not.toHaveBeenCalled();
      }
      dispatch("touchend", step === "move" ? 115 : 160, 42, ".appbar h1");
      expect.soft(paperWidth(incoming)).toBe(0);
      expect.soft(title.getBoundingClientRect().x).toBe(start);
      expect(incoming).not.toHaveAttribute("data-approaching");
      expect(go).toHaveBeenCalledExactlyOnceWith("/discover");
    } finally {
      await browser.send("Emulation.setDataSaverOverride", {});
    }
  },
);
