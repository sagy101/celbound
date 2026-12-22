import { ViewingContext } from "../settings/viewing";
import { market } from "../streaming/viewing-fixture";
import { Shell } from "../../ui/shell";
import { expectCompactTargets, waitForSheetMotion } from "../../tests/compact-target";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { mount } from "../show/components/catalog-fixture";
import { DiscoverPage } from "./DiscoverPage";
import type { DiscoverCard } from "./types";
import "../../ui/tokens.css";

const pick: DiscoverCard = {
  id: 2,
  tmdbId: 20,
  title: "Last Train",
  poster: null,
  banner: null,
  trailer: "https://www.youtube.com/watch?v=AtJMSUpG9GQ",
  genres: ["Adventure"],
  services: ["Crunchyroll"],
  premiere: "1 Jan 2027",
  score: 86,
  why: "Your library favours Adventure",
  wildcard: false,
  inLibrary: false,
};
let cleanup: () => void;
afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty("font-size");
});

it.each([
  [360, 800, 100],
  [800, 360, 100],
  [360, 800, 200],
  [800, 360, 200],
  [1440, 900, 100],
] as const)(
  "fits independent actions on one line and opens listings from the provider at %i × %i scale %i",
  async (width, height, scale) => {
    await page.viewport(width, height);
    document.documentElement.style.fontSize = String(scale) + "%";
    const lookup = vi.fn().mockResolvedValue({});
    const write = vi.fn();
    const picks = [
      pick,
      { ...pick, id: 3, tmdbId: 21, title: "Night Bus" },
      { ...pick, id: 4, tmdbId: 22, title: "Water", trailer: null, services: [] },
    ];
    cleanup = mount(
      <ViewingContext.Provider value={market}>
        <DiscoverPage
          data={{ season: "Fall", nextSeason: "Winter", picks, sequels: [], upcoming: [] }}
          lookup={lookup}
          add={write}
          dismiss={write}
        />
      </ViewingContext.Provider>,
    );
    await document.fonts.ready;
    for (const { title, trailer } of picks) {
      const labels = [
        "Add " + title,
        ...(trailer ? ["Trailer · " + title] : []),
        "Not interested in " + title,
      ];
      const buttons = labels.map((name) =>
        page.getByRole("button", { name, exact: true }).element(),
      );
      const top = buttons[0]?.getBoundingClientRect().top;
      let edge = 0;
      for (const button of buttons) {
        const box = button.getBoundingClientRect();
        expect(box.top).toBe(top);
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.left).toBeGreaterThanOrEqual(edge);
        expect(box.right).toBeLessThanOrEqual(width);
        edge = box.right;
      }
    }
    const provider = page.getByRole("button", { name: /Where to watch Last Train/ });
    await expect.element(provider).toHaveTextContent("Worldwide · Crunchyroll");
    await provider.click();
    await expect.element(page.getByRole("dialog")).toBeVisible();
    expect(lookup).toHaveBeenCalledExactlyOnceWith(20);
    await waitForSheetMotion(page.getByRole("dialog").element());
    expectCompactTargets("Close");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect.element(provider).toHaveFocus();
    expect(write).not.toHaveBeenCalled();
  },
);

it.each([
  ["object", "number", 200, 360],
  ["object", "number", 200, 800],
  ["number", "object", 100, 360],
] as const)(
  "offers an explicit reload when an open tab sends %s instead of %s at %i percent on %i px",
  async (sent, expected, scale, width) => {
    await page.viewport(width, width === 360 ? 800 : 360);
    const title = "Last Train to the City Beyond the Last Station on the Night Line";
    document.documentElement.style.fontSize = String(scale) + "%";
    const validation = JSON.stringify([
      {
        expected,
        code: "invalid_type",
        path: [],
        message: `Invalid input: expected ${expected}, received ${sent}`,
      },
    ]);
    const dismiss = vi.fn().mockRejectedValue(new Error(validation));
    cleanup = mount(
      <Shell path="/discover" date="2026-12-14">
        <DiscoverPage
          data={{
            season: "Fall",
            nextSeason: "Winter",
            picks: [{ ...pick, title }],
            sequels: [],
            upcoming: [],
          }}
          add={vi.fn()}
          dismiss={dismiss}
        />
      </Shell>,
    );
    const reloads: string[] = [];
    const intercept = (event: NavigateEvent) => {
      event.preventDefault();
      reloads.push(event.navigationType);
    };
    window.navigation.addEventListener("navigate", intercept);
    try {
      await page.getByRole("button", { name: "Not interested in " + title }).click();
      const alert = page.getByRole("alert");
      await expect.element(alert).toBeVisible();
      expect(alert.element().textContent).toBe(
        `Could not hide ${title}. Reload Discover and try again.`,
      );
      await expect.element(page.getByRole("heading", { name: title })).toBeVisible();
      expect(reloads).toEqual([]);
      const reload = page.getByRole("button", { name: "Reload Discover" });
      await expect.element(reload, { timeout: 1000 }).toBeVisible();
      for (const target of [
        reload.element(),
        page.getByRole("button", { name: "Dismiss" }).element(),
      ]) {
        const box = target.getBoundingClientRect();
        expect(
          target.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 4)),
        ).toBe(true);
      }
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      const credits = page.getByRole("region", { name: "Credits" }).element();
      const credit = credits.querySelector("p:last-child");
      if (!credit) throw Error("Missing credit text");
      const box = credit.getBoundingClientRect();
      expect(
        credit.contains(document.elementFromPoint(box.left + 4, box.bottom - 4)),
        "Last credit",
      ).toBe(true);
      reload.element().focus();
      await userEvent.keyboard("{Enter}");
      expect(reloads).toEqual(["reload"]);
      await expect.element(reload, { timeout: 500 }).toBeDisabled();
      expect(reload.element().textContent).toContain("Reloading");
      expect(reload.element().getAttribute("aria-busy")).toBe("true");
      expect(dismiss).toHaveBeenCalledExactlyOnceWith(2, 20);
    } finally {
      window.navigation.removeEventListener("navigate", intercept);
    }
  },
);

it("keeps the failed hide and the following decision at the same height on a phone", async () => {
  await page.viewport(360, 800);
  document.documentElement.style.fontSize = "200%";
  const dismiss = vi.fn().mockRejectedValueOnce(new Error("offline"));
  const picks = [
    pick,
    { ...pick, id: 3, tmdbId: 21, title: "Night Bus" },
    { ...pick, id: 4, tmdbId: 22, title: "Water" },
  ];
  cleanup = mount(
    <DiscoverPage
      data={{ season: "Fall", nextSeason: "Winter", picks, sequels: [], upcoming: [] }}
      add={vi.fn()}
      dismiss={dismiss}
    />,
  );
  await document.fonts.ready;
  const hide = page.getByRole("button", { name: "Not interested in Night Bus" });
  const next = page.getByRole("button", { name: "Add Water" }).element();
  const gap = () => next.getBoundingClientRect().top - hideButton.getBoundingClientRect().top;
  const hideButton = hide.element();
  const before = gap();
  await hide.click();
  await expect.element(page.getByRole("button", { name: "Retry hiding Night Bus" })).toHaveFocus();
  expect(gap()).toBeCloseTo(before, 1);
  expect(dismiss).toHaveBeenCalledExactlyOnceWith(3, 21);
});

it.each([
  [360, 800, 100],
  [800, 360, 100],
  [360, 800, 200],
  [800, 360, 200],
] as const)(
  "keeps a failed action tappable above the dock at %i × %i scale %i",
  async (width, height, scale) => {
    await page.viewport(width, height);
    document.documentElement.style.fontSize = String(scale) + "%";
    let reject!: (error: Error) => void;
    const held = new Promise<void>((_, fail) => {
      reject = fail;
    });
    const dismiss = vi.fn().mockReturnValueOnce(held).mockResolvedValue(undefined);
    const picks = Array.from({ length: 8 }, (_, i) => ({
      ...pick,
      id: i + 1,
      tmdbId: i + 1,
      title: "Train " + String(i + 1),
    }));
    cleanup = mount(
      <Shell path="/discover" date="2026-12-14">
        <DiscoverPage
          data={{ season: "Fall", nextSeason: "Winter", picks, sequels: [], upcoming: [] }}
          add={vi.fn()}
          dismiss={dismiss}
        />
      </Shell>,
    );
    await document.fonts.ready;
    const button = page.getByRole("button", { name: "Not interested in Train 2" }).element();
    const bounds = button.getBoundingClientRect();
    const x = bounds.x + bounds.width / 2,
      y = height - 100;
    window.scrollBy({ top: bounds.y + bounds.height / 2 - y, behavior: "instant" });
    const hit = () => button.contains(document.elementFromPoint(x, y));
    expect(hit()).toBe(true);
    const frame = window.frameElement?.getBoundingClientRect();
    const point = {
      x: (frame?.x ?? 0) + x * (frame ? frame.width / innerWidth : 1),
      y: (frame?.y ?? 0) + y * (frame ? frame.height / innerHeight : 1),
    };
    const browser = cdp();
    const tap = async () => {
      await browser.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      await browser.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    await browser.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      await tap();
      await expect
        .element(page.getByRole("button", { name: "Hiding Train 2…" }), { timeout: 700 })
        .toBeDisabled();
      expect.soft(hit(), "pending").toBe(true);
      reject(new Error("Could not save. Try again."));
      await expect
        .element(page.getByRole("button", { name: "Retry hiding Train 2" }), { timeout: 700 })
        .toBeEnabled();
      expect(hit(), "retry").toBe(true);
      await tap();
      await expect.poll(() => dismiss.mock.calls.length, { timeout: 700 }).toBe(2);
    } finally {
      await browser.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  },
);

it.each([100, 200])(
  "binds the story cue to the top of a wrapped title at %i percent",
  async (scale) => {
    await page.viewport(360, 800);
    document.documentElement.style.fontSize = String(scale) + "%";
    const title = "A Pocket Full of Rain";
    const picks = [
      { ...pick, title },
      { ...pick, id: 3, tmdbId: 21 },
    ];
    cleanup = mount(
      <Shell path="/discover" date="2026-12-14">
        <DiscoverPage
          data={{ season: "Fall", nextSeason: "Winter", picks, sequels: [], upcoming: [] }}
          add={vi.fn()}
          dismiss={vi.fn()}
        />
      </Shell>,
    );
    await document.fonts.ready;
    for (const item of picks) {
      const link = page.getByRole("link", { name: item.title, exact: true }).element();
      link.scrollIntoView({ block: "center", behavior: "instant" });
      const panel = link.closest(".discover-copy")?.getBoundingClientRect();
      const cue = link.querySelector("svg")?.getBoundingClientRect();
      if (!panel || !cue) throw Error("Missing story entry");
      expect(cue.top - panel.top).toBeLessThanOrEqual(13);
      expect(cue.width).toBeGreaterThanOrEqual(scale === 200 ? 30 : 22);
      expect(
        link.contains(document.elementFromPoint(cue.x + cue.width / 2, cue.y + cue.height / 2)),
      ).toBe(true);
      if (item.title === title && scale === 200) {
        const range = document.createRange();
        const text = link.lastChild;
        if (!(text instanceof Text)) throw Error("Missing title");
        range.selectNodeContents(text);
        const lines = Array.from(range.getClientRects()).filter((rect) => rect.height > 50);
        expect(lines).toHaveLength(2);
      }
    }
  },
);

it.each([100, 200])(
  "returns from a landscape poster to a visible title above the dock at %i percent",
  async (scale) => {
    await page.viewport(800, 360);
    document.documentElement.style.fontSize = String(scale) + "%";
    const picks = [pick, { ...pick, id: 3, tmdbId: 21, title: "Night crossing" }];
    cleanup = mount(
      <Shell path="/discover" date="2026-12-14">
        <DiscoverPage
          data={{ season: "Fall", nextSeason: "Winter", picks, sequels: [], upcoming: [] }}
          add={vi.fn()}
          dismiss={vi.fn()}
        />
      </Shell>,
    );
    await document.fonts.ready;
    const title = page.getByRole("link", { name: "Night crossing", exact: true });
    const link = title.element();
    const poster = link.closest("article")?.querySelector("a");
    if (!poster) throw Error("Missing artwork");
    window.scrollBy({ top: poster.getBoundingClientRect().top - 60, behavior: "instant" });
    await userEvent.click(poster);
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(title).toHaveFocus();
    const cue = link.querySelector("svg")?.getBoundingClientRect();
    if (!cue) throw Error("Missing bookmark");
    expect(
      link.contains(document.elementFromPoint(cue.x + cue.width / 2, cue.y + cue.height / 2)),
    ).toBe(true);
  },
);

it.each(["click", "Enter"])(
  "ignores a jacket drag but records the following %s as a deliberate view",
  async (gesture) => {
    await page.viewport(360, 800);
    const onView = vi.fn();
    const write = vi.fn();
    const picks = [{ ...pick, poster: "/issue-cat.webp" }];
    const { href } = window.location;
    const unmount = mount(
      <DiscoverPage
        data={{ season: "Fall", nextSeason: "Winter", picks, sequels: [], upcoming: [] }}
        onView={onView}
        add={write}
        dismiss={write}
      />,
    );
    cleanup = () => {
      unmount();
      history.replaceState(null, "", href);
    };
    const book = page.getByRole("link", { name: "Open story · Celbound Last Train" });
    const el = book.element();
    // Keep less than half the card in view so a slow click cannot become a dwell.
    const card = el.closest("article");
    if (!card) throw Error("Missing Discover card");
    card.style.minHeight = "210vh";
    await document.fonts.ready;
    el.scrollIntoView({ block: "center", behavior: "instant" });
    const box = el.getBoundingClientRect();
    const frame = window.frameElement?.getBoundingClientRect();
    const x = (frame?.x ?? 0) + (box.left + box.width / 2) * (frame ? frame.width / innerWidth : 1);
    const y =
      (frame?.y ?? 0) + (box.top + box.height / 2) * (frame ? frame.height / innerHeight : 1);
    const border = () => getComputedStyle(el, "::after").boxShadow;
    const idle = border();
    const browser = cdp();
    await browser.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    // The browser's tap rectangle can survive the cover and tint the open page.
    expect
      .soft(getComputedStyle(el).getPropertyValue("-webkit-tap-highlight-color"))
      .toBe("rgba(0, 0, 0, 0)");
    expect.soft(border()).not.toBe(idle);
    expect.soft(el.getBoundingClientRect().toJSON()).toEqual(box.toJSON());
    await browser.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: x + 28,
      y,
      button: "left",
      buttons: 1,
    });
    await browser.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: x + 28,
      y,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(onView).not.toHaveBeenCalled();
    if (gesture === "click") await book.click();
    else {
      el.focus();
      await userEvent.keyboard("{Enter}");
    }
    await expect.element(page.getByRole("dialog", { name: "Last Train" })).toBeVisible();
    expect(onView.mock.calls).toEqual([[{ id: 2, lead: true, position: 1, kind: "action" }]]);
    expect(write).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  },
);
