import { expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { observe } from "./observe";

it("requires one continuous visible second, restarts after occlusion and excludes covered time", async () => {
  const card = document.createElement("article"),
    dialog = document.createElement("dialog");
  document.body.append(card, dialog);
  Object.assign(card.style, {
    position: "fixed",
    top: "0",
    left: "0",
    width: "100px",
    height: "100px",
  });
  const seen = vi.fn();
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const stop = observe(card, seen);
  try {
    await wait(400);
    card.style.left = "-60px";
    await wait(1100);
    expect(seen).not.toHaveBeenCalled();
    card.style.left = "-50px";
    await wait(400);
    dialog.showModal();
    await wait(1100);
    expect(seen).not.toHaveBeenCalled();
    dialog.close();
    await wait(550);
    expect(seen).not.toHaveBeenCalled();
    await expect.poll(() => seen.mock.calls.length, { timeout: 1700 }).toBe(1);
    expect(seen).toHaveBeenCalledWith("dwell");
  } finally {
    stop();
    card.remove();
    dialog.remove();
  }
});
it("accepts deliberate actions immediately, drops hidden time and stops on cleanup", async () => {
  const card = document.createElement("article"),
    button = document.createElement("button");
  card.append(button);
  document.body.append(card);
  Object.assign(card.style, {
    position: "fixed",
    top: "0",
    left: "0",
    width: "100px",
    height: "100px",
  });
  const seen = vi.fn();
  const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const stop = observe(card, seen);
  try {
    await new Promise<void>((resolve) => setTimeout(resolve, 1150));
    button.click();
    expect(seen).not.toHaveBeenCalled();
    state.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    button.click();
    expect(seen).not.toHaveBeenCalled();
    // Leave the button visible but less than half the card exposed. A slow
    // browser click must not race a legitimate one-second dwell.
    card.style.top = "calc(100vh - 45px)";
    button.textContent = "Show";
    await userEvent.click(button);
    await userEvent.click(button);
    expect(seen.mock.calls).toEqual([["action"]]);
    const second = vi.fn();
    observe(card, second)();
    button.click();
    expect(second).not.toHaveBeenCalled();
  } finally {
    stop();
    state.mockRestore();
    card.remove();
  }
});

it("excludes the fixed tab bar, transparent cards and covered illustrations", async () => {
  const bar = document.createElement("nav");
  bar.className = "mast";
  bar.style.cssText = "position:fixed;bottom:0;left:0;width:100%;height:80px;z-index:100";
  const els = ["bottom:-30px", "top:0;opacity:0", "top:0;visibility:hidden", "top:0"].map(
    (extra, i) => {
      const el = document.createElement("article");
      el.style.cssText =
        "position:fixed;width:60px;height:200px;left:" + String(i * 70) + "px;" + extra;
      document.body.append(el);
      return el;
    },
  );
  const layer = document.createElement("div");
  layer.style.cssText =
    "position:fixed;top:0;left:210px;width:80px;height:200px;z-index:110;background:white";
  document.body.append(bar, layer);
  const seen = vi.fn();
  const observers = els.map((el) => observe(el, seen));
  try {
    await new Promise<void>((resolve) => setTimeout(resolve, 1300));
    expect(seen).not.toHaveBeenCalled();
  } finally {
    for (const stop of observers) stop();
    for (const el of [...els, bar, layer]) el.remove();
  }
});
it("retries a failed measurement once without holding up a click", async () => {
  const card = document.createElement("article"),
    button = document.createElement("button");
  button.textContent = "Plan";
  card.append(button);
  document.body.append(card);
  const add = vi.fn();
  button.onclick = add;
  const save = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValue(undefined);
  const stop = observe(card, save);
  try {
    await userEvent.click(button);
    expect(add).toHaveBeenCalledOnce();
    await expect.poll(() => save.mock.calls.length).toBe(2);
  } finally {
    stop();
    card.remove();
  }
});

it("restarts dwell after a brief inline visibility change", async () => {
  const card = document.createElement("article");
  card.style.cssText = "position:fixed;left:0;top:0;width:120px;height:120px";
  document.body.append(card);
  const seen = vi.fn();
  const stop = observe(card, seen);
  const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
  try {
    await wait(300);
    card.style.opacity = "0";
    await wait(500);
    card.style.opacity = "1";
    await wait(400);
    expect(seen).not.toHaveBeenCalled();
    await expect.poll(() => seen.mock.calls.length).toBe(1);
  } finally {
    stop();
    card.remove();
  }
});

// Vitest's nested frame cannot pinch-zoom independently. Move only the visual
// viewport and keep a real layout, hit test and IntersectionObserver.
it.each(["width resize", "height resize", "horizontal pan", "vertical pan"])(
  "requires a fresh continuous second at or above half visibility after a %s",
  async (change) => {
    const view = window.visualViewport;
    if (!view) throw Error("Expected visual viewport");
    const card = document.createElement("article");
    const mast = document.createElement("nav");
    mast.className = "mast";
    mast.style.cssText = "position:fixed;left:0;bottom:0;width:100%;height:80px;z-index:10";
    const dock = change === "vertical pan";
    // After a horizontal pan the original left edge lies behind an overlay.
    if (change === "horizontal pan")
      mast.style.cssText = "position:fixed;left:0;top:0;width:100px;height:220px;z-index:10";
    card.style.cssText =
      "position:fixed;left:20px;width:200px;height:200px;" + (dock ? "bottom:30px" : "top:20px");
    document.body.append(card, mast);
    const seen = vi.fn();
    const event = change.endsWith("resize") ? "resize" : "scroll";
    const move = () => view.dispatchEvent(new Event(event));
    let clipped = 0;
    vi.spyOn(view, "width", "get").mockImplementation(() =>
      change === "width resize" ? 120 - clipped : change === "horizontal pan" ? 100 : 220,
    );
    vi.spyOn(view, "offsetLeft", "get").mockImplementation(() =>
      change === "horizontal pan" ? 120 + clipped : 0,
    );
    vi.spyOn(view, "offsetTop", "get").mockImplementation(() =>
      dock ? innerHeight - 180 + clipped : 0,
    );
    vi.spyOn(view, "height", "get").mockImplementation(() =>
      dock ? 180 - clipped : change === "height resize" ? 120 - clipped : 220,
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stop = observe(card, seen);
    try {
      // Let the native intersection callback start the initial clock.
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      vi.advanceTimersByTime(600);
      // Only 99 of the card's 200 pixels remain on one axis.
      clipped = 1;
      move();
      vi.advanceTimersByTime(50);
      clipped = 0;
      move();
      vi.advanceTimersByTime(999);
      expect(seen).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(seen.mock.calls).toEqual([["dwell"]]);
    } finally {
      stop();
      vi.useRealTimers();
      vi.restoreAllMocks();
      card.remove();
      mast.remove();
    }
  },
);

it("ignores a sliver during dwell but keeps deliberate actions at zoom and stops on cleanup", async () => {
  const view = window.visualViewport;
  if (!view) throw Error("Expected visual viewport");
  const card = document.createElement("article");
  card.style.cssText = "position:fixed;left:20px;top:20px;width:310px;height:380px";
  const button = document.createElement("button");
  button.textContent = "Show";
  card.append(button);
  document.body.append(card);
  const width = vi.spyOn(view, "width", "get").mockReturnValue(120);
  vi.spyOn(view, "height", "get").mockReturnValue(800 / 3);
  const seen = vi.fn(),
    stopped = vi.fn();
  const stop = observe(card, seen);
  const cleanup = observe(card, stopped);
  try {
    await new Promise<void>((resolve) => setTimeout(resolve, 1150));
    expect(seen).not.toHaveBeenCalled();
    cleanup();
    await userEvent.click(button);
    expect(seen.mock.calls).toEqual([["action"]]);
    width.mockReturnValue(360);
    view.dispatchEvent(new Event("resize"));
    view.dispatchEvent(new Event("scroll"));
    await userEvent.click(button);
    expect(stopped).not.toHaveBeenCalled();
    expect(seen).toHaveBeenCalledOnce();
  } finally {
    cleanup();
    stop();
    vi.restoreAllMocks();
    card.remove();
  }
});

it.each(["discover-notice", "undo-toast"])(
  "restarts dwell when a %s leaves less than half the card clear despite a visible centre",
  async (kind) => {
    const card = document.createElement("article");
    const bar = document.createElement("nav");
    const notice = document.createElement("div");
    card.style.cssText = "position:fixed;left:20px;bottom:0;width:200px;height:200px";
    bar.className = "mast";
    bar.style.cssText = "position:fixed;left:0;bottom:0;width:100%;height:60px;z-index:10";
    notice.className = kind;
    notice.style.cssText =
      "position:fixed;left:20px;bottom:70px;width:200px;height:41px;z-index:11";
    document.body.append(card, bar);
    const seen = vi.fn();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stop = observe(card, seen);
    try {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      vi.advanceTimersByTime(600);
      document.body.append(notice);
      await new Promise(requestAnimationFrame);
      expect(document.elementFromPoint(120, innerHeight - 130)).toBe(card);
      // The bar and the notice together leave just 99 of 200 rows visible.
      vi.advanceTimersByTime(1050);
      expect(seen).not.toHaveBeenCalled();
      notice.remove();
      await new Promise(requestAnimationFrame);
      vi.advanceTimersByTime(999);
      expect(seen).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(seen.mock.calls).toEqual([["dwell"]]);
    } finally {
      stop();
      vi.useRealTimers();
      for (const el of [card, bar, notice]) el.remove();
    }
  },
);

it("counts only the union of notice and receipt overlap inside a clipped card", async () => {
  const card = document.createElement("article");
  const notice = document.createElement("div");
  const receipt = document.createElement("div");
  card.style.cssText = "position:fixed;left:20px;top:-60px;width:200px;height:200px";
  notice.className = "discover-notice undo-toast";
  receipt.className = "undo-toast";
  notice.style.cssText = "position:fixed;left:0;top:-10px;width:140px;height:50px;z-index:10";
  receipt.style.cssText = "position:fixed;left:100px;top:0;width:150px;height:41px;z-index:11";
  document.body.append(card, notice, receipt);
  const seen = vi.fn();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const stop = observe(card, seen);
  try {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    vi.advanceTimersByTime(1100);
    expect(seen).not.toHaveBeenCalled();
    // From 140 visible rows, the two overlapping notices cover exactly 40.
    receipt.style.height = "40px";
    await new Promise(requestAnimationFrame);
    vi.advanceTimersByTime(1000);
    expect(seen.mock.calls).toEqual([["dwell"]]);
  } finally {
    stop();
    vi.useRealTimers();
    for (const el of [card, notice, receipt]) el.remove();
  }
});

it("clips partial navigation and rechecks a notice moved above the controls", async () => {
  const card = document.createElement("article");
  const rail = document.createElement("nav");
  const notice = document.createElement("div");
  const rules = document.createElement("style");
  card.style.cssText = "position:fixed;left:0;top:0;width:200px;height:200px";
  rail.className = "mast";
  rail.style.cssText = "position:fixed;top:0;left:0;width:80px;height:200px;z-index:10";
  notice.className = "discover-notice";
  notice.style.cssText = "position:fixed;left:0;width:200px;height:34px;z-index:11";
  rules.textContent = ".discover-notice{top:166px}.discover-notice[data-above]{top:-1px}";
  document.body.append(rules, card, rail, notice);
  const seen = vi.fn();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const stop = observe(card, seen);
  try {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    // The rail leaves 120px exposed. Moving the notice changes 166 to 167 clear rows.
    vi.advanceTimersByTime(1100);
    expect(seen).not.toHaveBeenCalled();
    notice.setAttribute("data-above", "");
    await new Promise(requestAnimationFrame);
    vi.advanceTimersByTime(1000);
    expect(seen.mock.calls).toEqual([["dwell"]]);
  } finally {
    stop();
    vi.useRealTimers();
    for (const el of [rules, card, rail, notice]) el.remove();
  }
});

it("counts a trusted press on the Wildcard explanation as a deliberate view", async () => {
  const card = document.createElement("article");
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Why a wildcard?";
  details.append(summary);
  card.append(details);
  document.body.append(card);
  const seen = vi.fn();
  const stop = observe(card, seen);
  try {
    await userEvent.click(summary);
    expect(details.open).toBe(true);
    expect(seen.mock.calls).toEqual([["action"]]);
  } finally {
    stop();
    card.remove();
  }
});

it("restarts dwell when text alone expands and retracts a receipt", async () => {
  const card = document.createElement("article");
  const notice = document.createElement("div");
  const copy = document.createTextNode("Saving");
  notice.append(copy);
  notice.className = "discover-notice";
  card.style.cssText = "position:fixed;top:0;left:0;width:200px;height:200px";
  notice.style.cssText =
    "position:fixed;top:0;left:0;width:200px;white-space:pre;line-height:40px;z-index:10";
  document.body.append(card, notice);
  const seen = vi.fn();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const stop = observe(card, seen);
  try {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    vi.advanceTimersByTime(350);
    copy.data = "Saving\nAdded\nRetry";
    await new Promise(requestAnimationFrame);
    expect(notice.getBoundingClientRect().height).toBe(120);
    vi.advanceTimersByTime(350);
    copy.data = "Added";
    await new Promise(requestAnimationFrame);
    vi.advanceTimersByTime(999);
    expect(seen).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(seen.mock.calls).toEqual([["dwell"]]);
  } finally {
    stop();
    vi.useRealTimers();
    card.remove();
    notice.remove();
  }
});

it("counts the clear area around a centred receipt but still detects a layer beneath it", async () => {
  const card = document.createElement("article");
  const receipt = document.createElement("div");
  const overlay = document.createElement("div");
  card.style.cssText = "position:fixed;left:0;top:0;width:200px;height:200px";
  overlay.style.cssText = card.style.cssText + "z-index:10;background:white";
  receipt.className = "undo-toast discover-notice";
  receipt.innerHTML = "<span>Unable to save</span>";
  receipt.style.cssText =
    "position:fixed;top:50px;left:0;width:200px;height:100px;z-index:11;display:grid";
  document.body.append(card, overlay, receipt);
  const seen = vi.fn();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const stop = observe(card, seen);
  try {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    expect(document.elementFromPoint(100, 100)).toBe(receipt.firstElementChild);
    vi.advanceTimersByTime(1000);
    expect(seen).not.toHaveBeenCalled();
    overlay.remove();
    receipt.style.height = "101px";
    await new Promise(requestAnimationFrame);
    vi.advanceTimersByTime(1000);
    expect(seen).not.toHaveBeenCalled();
    receipt.style.height = "100px";
    await new Promise(requestAnimationFrame);
    vi.advanceTimersByTime(999);
    expect(seen).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(seen.mock.calls).toEqual([["dwell"]]);
  } finally {
    stop();
    vi.useRealTimers();
    for (const el of [card, overlay, receipt]) el.remove();
  }
});
