import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import ui from "@fontsource/zen-kaku-gothic-new/files/zen-kaku-gothic-new-latin-700-normal.woff2?url";
import { mount } from "../show/components/catalog-fixture";
import { Story } from "./Story";
import "../../ui/tokens.css";

const play = page.getByRole("button", { name: "Play trailer" });
const close = page.getByRole("button", { name: "Close trailer" });
const external = page.getByRole("link", { name: "Watch on YouTube" });
const player = () => document.querySelector("iframe");
const url = "https://www.youtube.com/watch?v=DemoVideo00";
let cleanup: () => void;

function open(start = false, trailer = url) {
  cleanup = mount(
    <Story
      id={4}
      poster={null}
      title="Last Train to the City Beyond the Sea"
      guide={{ index: 1, total: 7, turn: vi.fn() }}
      why={"A long printed introduction. ".repeat(14)}
      trailer={trailer}
      playTrailer={start}
      lookup={() => Promise.resolve({})}
      close={vi.fn()}
      read={() =>
        Promise.resolve({
          title: "Last Train",
          original: "Last Train",
          overview: "Beyond the sea. ".repeat(125),
          status: "Returning Series",
          genres: ["Adventure"],
          poster: null,
          backdrop: null,
          year: "2026",
          seasons: 1,
          episodes: 12,
          inLibrary: false,
        })
      }
    >
      <button>Plan series</button>
    </Story>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  [320, 568],
  [390, 844],
  [568, 320],
  [720, 390],
  [721, 390],
  [844, 390],
  [1440, 900],
])("opens one fully visible player with reachable controls at %i × %i", async (width, height) => {
  await page.viewport(width, height);
  open(true);
  await document.fonts.ready;
  // Font and guide reflow can arrive on different paints. Wait for the
  // actual player corners to be unobstructed, not just an attached iframe.
  await expect
    .poll(
      () => {
        const frame = player();
        if (!frame) return false;
        const box = frame.getBoundingClientRect();
        const xs = [box.left + 3, box.right - 3];
        const ys = [box.top + 3, box.bottom - 3];
        return (
          box.width >= 200 &&
          box.height >= 200 &&
          xs.every((x) => ys.every((y) => document.elementFromPoint(x, y) === frame))
        );
      },
      { timeout: 1000 },
    )
    .toBe(true);
  for (const button of [close, external]) {
    const el = button.element();
    const rect = el.getBoundingClientRect();
    expect(
      el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
    ).toBe(true);
  }
  expect(document.querySelectorAll("iframe")).toHaveLength(1);
  await close.click();
  await expect.element(play).toHaveFocus();
  expect(player()).toBeNull();
});

it.each([360, 1440])(
  "returns to the exact passage after closing the trailer at %i",
  async (width) => {
    await page.viewport(width, 800);
    open();
    await expect
      .element(page.getByRole("heading", { name: "Full series · Last Train" }))
      .toBeVisible();
    await document.fonts.ready;
    const sheet = page.getByRole("dialog").element();
    // On desktop the cover can still be opening during a quick Play and Close.
    const hinge = sheet.querySelector(".story-plate")?.getAnimations()[0];
    if (hinge) {
      hinge.pause();
      hinge.currentTime = 0;
    }
    const button = play.element();
    button.scrollIntoView({ block: "center", behavior: "instant" });
    button.focus({ preventScroll: true });
    const start = sheet.scrollTop;
    await userEvent.keyboard("{Enter}");
    await expect.poll(player, { timeout: 800 }).not.toBeNull();
    await expect.element(close).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(play).toHaveFocus();
    await new Promise(requestAnimationFrame);
    hinge?.finish();
    await new Promise(requestAnimationFrame);
    expect(sheet.scrollTop).toBe(start);
    expect(exposed(button)).toBe(true);
  },
);

it("stops when a scroll moves part of the player behind the header and stays closed on return", async () => {
  await page.viewport(390, 844);
  open();
  await play.click();
  const sheet = page.getByRole("dialog").element();
  const frame = player();
  if (!frame) throw new Error("Missing player");
  const start = sheet.scrollTop;
  sheet.scrollBy(0, frame.getBoundingClientRect().top - sheet.getBoundingClientRect().top - 15);
  await expect.poll(player, { timeout: 700 }).toBeNull();
  sheet.scrollTop = start;
  await new Promise(requestAnimationFrame);
  expect(player()).toBeNull();
});

it("ends a screening when a nested service lookup opens and leaves that lookup focused", async () => {
  await page.viewport(1440, 900);
  open();
  await play.click();
  await expect.poll(player, { timeout: 650 }).not.toBeNull();
  await page.getByRole("button", { name: /Where to watch/ }).click();
  const listings = page
    .getByRole("dialog", { name: "Last Train to the City Beyond the Sea" })
    .last();
  await expect.poll(player, { timeout: 700 }).toBeNull();
  await expect.element(listings.getByRole("button", { name: "Close", exact: true })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  expect(player()).toBeNull();
});

it("keeps external viewing independent and acts only once for held Enter", async () => {
  await page.viewport(390, 844);
  open();
  expect(player()).toBeNull();
  await expect.element(external, { timeout: 500 }).toHaveAttribute("href", url);
  play.element().focus();
  await userEvent.keyboard("{Enter>2/}");
  await expect.poll(player, { timeout: 650 }).not.toBeNull();
  await userEvent.keyboard("{Enter>2/}");
  await expect.element(play, { timeout: 650 }).toHaveFocus();
  expect(player()).toBeNull();
});

it("does not start a hidden request or start again after the tab is restored", async () => {
  await page.viewport(390, 844);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  open(true);
  await new Promise(requestAnimationFrame);
  expect(player()).toBeNull();
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  await new Promise(requestAnimationFrame);
  expect(player()).toBeNull();
  await play.click();
  await expect.poll(player, { timeout: 650 }).not.toBeNull();
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.poll(player).toBeNull();
});

it("keeps the external option but skips a player too small to view", async () => {
  await page.viewport(390, 240);
  open(true);
  await document.fonts.ready;
  await expect.element(page.getByText("Open on YouTube for more room.")).toBeVisible();
  expect(player()).toBeNull();
  await expect.element(external).toHaveAttribute("href", url);
  expect(parseFloat(getComputedStyle(external.element()).borderTopWidth)).toBeGreaterThan(0);
  const rect = external.element().getBoundingClientRect();
  expect(
    external
      .element()
      .contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
  ).toBe(true);
});

it("ignores an unrelated trailer host", () => {
  open(true, "https://example.com/watch?v=DemoVideo00");
  expect(player()).toBeNull();
  expect(play.all()).toHaveLength(0);
  expect(external.all()).toHaveLength(0);
});

function exposed(el: Element) {
  const box = el.getBoundingClientRect();
  const header = document.querySelector(".story-header");
  if (!header) throw new Error("Missing story header");
  return (
    box.top >= header.getBoundingClientRect().bottom &&
    el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
  );
}

it.each([
  [320, 240],
  [320, 320],
  [390, 240],
  [800, 360],
])("keeps fallback focus clear of the guide at doubled text, %i × %i", async (width, height) => {
  await page.viewport(width, height);
  const root = document.documentElement;
  const size = root.style.fontSize;
  try {
    root.style.fontSize = "200%";
    await document.fonts.load('700 2rem "Zen Kaku Gothic New"');
    open(true);
    await document.fonts.ready;
    await expect.element(page.getByText("Open on YouTube for more room.")).toBeVisible();
    expect(player()).toBeNull();
    const target = width === 320 && height === 240 ? external : play;
    await expect.element(target, { timeout: 500 }).toHaveFocus();
    expect(exposed(target.element())).toBe(true);
    expect(exposed(external.element())).toBe(true);
  } finally {
    root.style.fontSize = size;
  }
});

it("keeps the requested actions inside a short zoomed visual viewport", async () => {
  await page.viewport(360, 800);
  const view = window.visualViewport;
  if (!view) throw Error("Missing visual viewport");
  vi.spyOn(view, "offsetTop", "get").mockReturnValue(520);
  vi.spyOn(view, "height", "get").mockReturnValue(180);
  open(true);
  await document.fonts.ready;
  await expect.element(page.getByText("Open on YouTube for more room.")).toBeVisible();
  await expect.element(play).toHaveFocus();
  expect(player()).toBeNull();
  for (const action of [play, external]) {
    const rect = action.element().getBoundingClientRect();
    expect(rect.top).toBeGreaterThanOrEqual(view.offsetTop);
    expect(rect.bottom).toBeLessThanOrEqual(view.offsetTop + view.height);
  }
});

it("requires a new press before following a focused fallback link", async () => {
  await page.viewport(320, 240);
  const root = document.documentElement;
  const size = root.style.fontSize;
  try {
    root.style.fontSize = "200%";
    open();
    await document.fonts.ready;
    const follow = vi.fn((event: Event) => {
      event.preventDefault();
    });
    external.element().addEventListener("click", follow);
    play.element().focus();
    await userEvent.keyboard("{Enter>2/}");
    await expect.element(external, { timeout: 500 }).toHaveFocus();
    expect(follow).not.toHaveBeenCalled();
    await userEvent.tab({ shift: true });
    await expect.element(play).toHaveFocus();
    expect(exposed(play.element())).toBe(true);
    await userEvent.tab();
    await expect.element(external).toHaveFocus();
    const sheet = page.getByRole("dialog").element().getBoundingClientRect();
    expect(external.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(sheet.bottom);
    await userEvent.keyboard("{Enter}");
    expect(follow).toHaveBeenCalledOnce();
    expect(player()).toBeNull();
  } finally {
    root.style.fontSize = size;
  }
});

async function withLateFont(check: (release: () => Promise<void>) => Promise<void>) {
  await page.viewport(360, 280);
  const root = document.documentElement;
  const size = root.style.fontSize;
  const query = `?retry-font=${crypto.randomUUID()}`;
  const font = new FontFace("Delayed controls", `url("${ui}${query}")`, { display: "swap" });
  const gate = "/font-gate" + query;
  await fetch(gate, { method: "PUT" });
  try {
    document.fonts.add(font);
    root.style.setProperty("--ui", '"Delayed controls", system-ui');
    root.style.fontSize = "200%";
    open(true);
    await expect.element(page.getByText("Open on YouTube for more room.")).toBeVisible();
    await expect.element(play).toHaveFocus();
    await expect.element(page.getByText(/Returning Series/)).toBeVisible();
    await expect
      .poll(() => external.element().getBoundingClientRect().bottom)
      .toBeLessThanOrEqual(innerHeight);
    await check(async () => {
      expect(font.status).toBe("loading");
      await fetch(gate, { method: "DELETE" });
      await document.fonts.ready;
      expect(player()).toBeNull();
    });
  } finally {
    await fetch(gate, { method: "DELETE" });
    document.fonts.delete(font);
    root.style.removeProperty("--ui");
    root.style.fontSize = size;
  }
}

it("keeps the fallback visible when a late font unwraps the external link", () =>
  withLateFont(async (release) => {
    await release();
    await expect.element(play).toHaveFocus();
    expect(exposed(play.element())).toBe(true);
    expect(exposed(external.element())).toBe(true);
  }));

it.each(["scroll", "PageDown"])(
  "keeps the reader's %s position when a late font arrives",
  (action) =>
    withLateFont(async (release) => {
      const bottom = () => play.element().getBoundingClientRect().bottom;
      if (action === "scroll") page.getByRole("dialog").element().scrollBy(0, 155);
      else await userEvent.keyboard("{PageDown}");
      await expect.poll(bottom).toBeLessThan(0);
      await release();
      expect(bottom()).toBeLessThan(0);
      await expect.element(play).toHaveFocus();
    }),
);

it("leaves focus on Close when a late font arrives", () =>
  withLateFont(async (release) => {
    const headerClose = page.getByRole("button", { name: "Close", exact: true });
    headerClose.element().focus();
    await release();
    await expect.element(headerClose).toHaveFocus();
  }));

it("respects zoom during a late font swap and reveals the next keyboard choice", () =>
  withLateFont(async (release) => {
    const view = window.visualViewport;
    if (!view) throw Error("Missing visual viewport");
    vi.spyOn(view, "height", "get").mockReturnValue(140);
    view.dispatchEvent(new Event("resize"));
    await release();
    await expect.element(play, { timeout: 500 }).toHaveFocus();
    await userEvent.tab();
    await expect.element(external).toHaveFocus();
    expect(exposed(external.element())).toBe(true);
    expect(external.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(view.height);
    await userEvent.tab({ shift: true });
    await expect.element(play).toHaveFocus();
    expect(exposed(play.element())).toBe(true);
    expect(play.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(view.height);
  }));

it.each([
  [568, 320],
  [720, 390],
])(
  "keeps keyboard focus on visible actions above a direct trailer at %i",
  async (width, height) => {
    await page.viewport(width, height);
    open(true);
    await expect.poll(player, { timeout: 800 }).not.toBeNull();
    await document.fonts.ready;
    const plan = page.getByRole("button", { name: "Plan series" });
    const listings = page.getByRole("button", { name: /Where to watch/ });
    const headerClose = page.getByRole("button", { name: "Close", exact: true });
    headerClose.element().focus({ preventScroll: true });
    for (const control of [plan, listings]) {
      await userEvent.keyboard("{Tab}");
      await expect.element(control).toHaveFocus();
      await expect.poll(() => exposed(control.element()), { timeout: 600 }).toBe(true);
    }
  },
);

it.each([
  [320, 568],
  [390, 568],
  [360, 640],
  [375, 667],
  [390, 844],
])(
  "exposes both actions or offers a safe external option at doubled text, %i × %i",
  async (width, height) => {
    await page.viewport(width, height);
    const root = document.documentElement;
    const size = root.style.fontSize;
    try {
      root.style.fontSize = "200%";
      open();
      await document.fonts.ready;
      await play.click();
      await new Promise(requestAnimationFrame);
      await expect
        .poll(() => exposed((player() ? close : play).element()), { timeout: 650 })
        .toBe(true);
      expect(exposed(external.element())).toBe(true);
      if (width === 320) {
        expect(player()).toBeNull();
        await expect.element(page.getByText("Open on YouTube for more room.")).toBeVisible();
        await page.viewport(390, 844);
        expect(player()).toBeNull();
        await play.click();
        await expect.poll(player, { timeout: 800 }).not.toBeNull();
      }
    } finally {
      root.style.fontSize = size;
    }
  },
);

it("starts keyboard traversal on the requested trailer and reaches the preceding actions in reverse", async () => {
  await page.viewport(568, 320);
  open(true);
  await expect.element(close, { timeout: 700 }).toHaveFocus();
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  const listings = page.getByRole("button", { name: /Where to watch/ });
  await expect.element(listings).toHaveFocus();
  await expect.poll(() => exposed(listings.element()), { timeout: 600 }).toBe(true);
});

it("ends the screening when scrolling hides just the controls above the frame", async () => {
  await page.viewport(390, 844);
  open();
  await play.click();
  const sheet = page.getByRole("dialog").element();
  const header = sheet.querySelector(".story-header");
  if (!header || !player()) throw new Error("Missing story screening");
  sheet.scrollBy(
    0,
    close.element().getBoundingClientRect().top - header.getBoundingClientRect().bottom + 8,
  );
  await expect.poll(player, { timeout: 700 }).toBeNull();
});

it.each(["skip", "load"])(
  "keeps the requested frame and returns focus on artwork %s",
  async (end) => {
    await page.viewport(360, 800);
    const browser = cdp();
    await browser.send("Fetch.enable", {
      patterns: [{ urlPattern: "https://www.youtube-nocookie.com/embed/*" }],
    });
    try {
      open();
      await play.click();
      await expect.poll(player, { timeout: 800 }).not.toBeNull();
      await document.fonts.ready;
      const frame = player();
      if (!frame) throw Error("Missing trailer");
      const skip = page.getByRole("button", { name: "Skip artwork" });
      await expect.element(skip, { timeout: 500 }).toBeVisible();
      const start = frame.getBoundingClientRect();
      const screen = frame.parentElement;
      if (!screen) throw Error("Missing screen");
      const artwork = () => getComputedStyle(screen, "::before").backgroundImage;
      expect(artwork()).not.toBe("none");
      expect(exposed(skip.element())).toBe(true);
      expect(exposed(frame)).toBe(true);
      skip.element().focus();
      if (end === "skip") await userEvent.keyboard("{Enter}");
      else {
        await userEvent.keyboard("{Space>}");
        frame.dispatchEvent(new Event("load"));
        await expect.element(skip).not.toBeInTheDocument();
        await userEvent.keyboard("{/Space}");
      }
      await expect.element(skip).not.toBeInTheDocument();
      await expect.element(close).toHaveFocus();
      expect(player()).toBe(frame);
      expect(artwork()).toBe("none");
      expect(frame.getBoundingClientRect().toJSON()).toEqual(start.toJSON());
      expect(exposed(frame)).toBe(true);
      await close.click();
      await play.click();
      await expect.element(skip).toBeVisible();
      skip.element().focus();
      await browser.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
      expect(skip.all()).toHaveLength(0);
      await expect.element(close, { timeout: 450 }).toHaveFocus();
      expect(player()).not.toBeNull();
    } finally {
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
      await browser.send("Fetch.disable");
    }
  },
);

it("keeps a visible loading cue until the trailer frame responds, without moving controls", async () => {
  await page.viewport(320, 568);
  const browser = cdp();
  await browser.send("Fetch.enable", {
    patterns: [{ urlPattern: "https://www.youtube-nocookie.com/embed/*" }],
  });
  try {
    open(true);
    await expect.poll(player, { timeout: 800 }).not.toBeNull();
    await document.fonts.ready;
    const loading = page.getByText("Opening trailer…");
    await expect.element(loading, { timeout: 500 }).toBeVisible();
    expect(exposed(loading.element())).toBe(true);
    expect(exposed(external.element())).toBe(true);
    const sound = page.getByText("Use the speaker for sound. No video? Try YouTube.");
    expect(sound.element().checkVisibility({ visibilityProperty: true })).toBe(false);
    const bounds = () => {
      const { x, y, width, height } = close.element().getBoundingClientRect();
      return [x, y, width, height];
    };
    const before = bounds();
    player()?.dispatchEvent(new Event("load"));
    await expect.element(sound, { timeout: 600 }).toBeVisible();
    expect(loading.element().checkVisibility({ visibilityProperty: true })).toBe(false);
    expect(bounds()).toEqual(before);
    await close.click();
    await play.click();
    await expect.element(loading).toBeVisible();
    await close.click();
    expect(player()).toBeNull();
    await expect.element(play).toHaveFocus();
  } finally {
    await browser.send("Fetch.disable");
  }
});

it.each(["resize", "scroll"])(
  "stops when the visual viewport clips the screening on %s",
  async (event) => {
    await page.viewport(390, 844);
    const view = window.visualViewport;
    if (!view) throw new Error("Missing visual viewport");
    open();
    await play.click();
    await expect.poll(player, { timeout: 700 }).not.toBeNull();
    // The browser runner's nested frame has the same visual and layout viewport.
    // Simulate pinch zoom or a pan without moving the story's own scroll position.
    const width = vi.spyOn(view, "width", "get").mockReturnValue(355);
    const pan = vi.spyOn(view, "offsetLeft", "get").mockReturnValue(15);
    view.dispatchEvent(new Event("resize"));
    await new Promise(requestAnimationFrame);
    const frame = player();
    if (!frame) throw new Error("Missing player");
    frame.focus();
    expect(document.activeElement).toBe(frame);
    if (event === "resize") width.mockReturnValue(195);
    else pan.mockReturnValue(35);
    view.dispatchEvent(new Event(event));
    await expect.poll(player, { timeout: 700 }).toBeNull();
    pan.mockRestore();
    width.mockRestore();
    view.dispatchEvent(new Event(event));
    await new Promise(requestAnimationFrame);
    expect(player()).toBeNull();
    await expect.element(play, { timeout: 700 }).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect.element(external).toHaveFocus();
  },
);

it.each(["player", "external link"])(
  "keeps the reading position when scrolling away with focus on the %s",
  async (target) => {
    await page.viewport(360, 800);
    open(true);
    await expect.poll(player, { timeout: 700 }).not.toBeNull();
    await document.fonts.ready;
    const sheet = page.getByRole("dialog").element();
    const frame = player();
    if (!frame) throw new Error("Missing player");
    const focused = target === "player" ? frame : external.element();
    focused.focus();
    expect(document.activeElement).toBe(focused);
    sheet.scrollBy(0, close.element().getBoundingClientRect().bottom + 10);
    const top = sheet.scrollTop;
    await expect.poll(player, { timeout: 700 }).toBeNull();
    await new Promise(requestAnimationFrame);
    expect(sheet.scrollTop).toBe(top);
    await expect.element(target === "player" ? play : external, { timeout: 700 }).toHaveFocus();
  },
);

it("keeps only the external option when opening in a clipped visual viewport", async () => {
  await page.viewport(390, 844);
  const view = window.visualViewport;
  if (!view) throw new Error("Missing visual viewport");
  vi.spyOn(view, "height", "get").mockReturnValue(422);
  open(true);
  await new Promise(requestAnimationFrame);
  expect(player()).toBeNull();
  await expect.element(external).toHaveAttribute("href", url);
  await expect.element(page.getByText("Open on YouTube for more room.")).toBeVisible();
});

it.each(["player", "external link"])(
  "returns keyboard focus after hiding a tab with focus on the %s",
  async (target) => {
    await page.viewport(360, 800);
    open(true);
    await expect.poll(player, { timeout: 800 }).not.toBeNull();
    const frame = player();
    if (!frame) throw new Error("Missing player");
    const focused = target === "player" ? frame : external.element();
    focused.focus();
    expect(document.activeElement).toBe(focused);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await expect.poll(player).toBeNull();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await expect.element(target === "player" ? play : external, { timeout: 600 }).toHaveFocus();
    expect(player()).toBeNull();
  },
);

it("offers a deliberate retry when the trailer stalls and cancels its deadline after load", async () => {
  await page.viewport(360, 800);
  const browser = cdp();
  await browser.send("Fetch.enable", {
    patterns: [{ urlPattern: "https://www.youtube-nocookie.com/embed/*" }],
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    open(true);
    await expect.poll(player, { timeout: 800 }).not.toBeNull();
    await document.fonts.ready;
    const frame = player();
    if (!frame) throw new Error("Missing player");
    frame.focus();
    await vi.advanceTimersByTimeAsync(11999);
    expect(player()).toBe(frame);
    // A pending resize can run between frame removal and the next paint.
    const collapse = new MutationObserver(() => {
      if (!frame.isConnected) window.dispatchEvent(new Event("resize"));
    });
    collapse.observe(document.body, { subtree: true, childList: true });
    try {
      await vi.advanceTimersByTimeAsync(1);
      await expect.poll(player, { timeout: 650 }).toBeNull();
      await new Promise(requestAnimationFrame);
    } finally {
      collapse.disconnect();
    }
    const retry = page.getByRole("button", { name: "Retry trailer" });
    expect(retry.all()).toHaveLength(1);
    await expect.element(retry, { timeout: 600 }).toHaveFocus();
    await expect.element(page.getByText("Trailer didn’t respond.")).toBeVisible();
    expect(exposed(retry.element())).toBe(true);
    expect(exposed(external.element())).toBe(true);
    await userEvent.keyboard("{Enter}");
    await expect.poll(player, { timeout: 650 }).not.toBeNull();
    const replacement = player();
    expect(replacement).not.toBe(frame);
    replacement?.dispatchEvent(new Event("load"));
    await expect
      .element(page.getByText("Use the speaker for sound. No video? Try YouTube."))
      .toBeVisible();
    await vi.advanceTimersByTimeAsync(12000);
    await new Promise(requestAnimationFrame);
    expect(player()).toBe(replacement);
  } finally {
    vi.useRealTimers();
    await browser.send("Fetch.disable");
  }
});
