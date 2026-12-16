import { ViewingContext } from "../settings/viewing";
import { market } from "../streaming/viewing-fixture";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { expectFocusedLink, expectNativeClick } from "../../tests/compact-target";
import { DiscoverPage } from "../discover/DiscoverPage";
import type { DiscoverCard } from "../discover/types";
import type { Details } from "./details";
import "../../ui/tokens.css";

function volume(id: number): DiscoverCard {
  return {
    id,
    tmdbId: id * 10,
    title: "Volume " + String(id),
    poster: null,
    banner: null,
    trailer: "https://www.youtube.com/watch?v=AtJMSUpG9GQ",
    genres: [],
    services: ["Studio"],
    premiere: null,
    score: 80 + id,
    why: "Reason " + String(id),
    wildcard: false,
    inLibrary: false,
  };
}

const original = location.href;
const story = page.getByRole("dialog");
const next = page.getByRole("button", { name: "Next story" });
const previous = page.getByRole("button", { name: "Previous story" });
const first = page.getByRole("link", { name: "Volume 1", exact: true });
let cleanup: () => void;
afterEach(() => {
  cleanup();
  history.replaceState(null, "", original);
});
function mount(read?: (id: number) => Promise<Details>, upcomingCount = 8, neighbor = volume(2)) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const add = vi.fn().mockResolvedValue({ inserted: true });
  const dismiss = vi.fn().mockResolvedValue(undefined);
  const data = {
    picks: [volume(1), neighbor, { ...volume(3), inLibrary: true }],
    sequels: [volume(4)],
    upcoming: [
      // Keep the incoming spread scrollable before details load so browser clamping
      // cannot disguise a missing scroll reset on a direct hash change.
      { ...volume(5), services: ["Other"], why: "A long printed introduction. ".repeat(90) },
      ...Array.from({ length: upcomingCount - 1 }, (_, i) => volume(i + 6)),
    ],
    season: "Fall",
    nextSeason: "Winter",
  };
  function render(card: DiscoverCard) {
    flushSync(() => {
      root.render(
        <ViewingContext.Provider value={market}>
          <DiscoverPage
            data={{ ...data, picks: [card, ...data.picks.slice(1)] }}
            {...(read && { read })}
            add={add}
            dismiss={dismiss}
            lookup={() => Promise.resolve({})}
          />
        </ViewingContext.Provider>,
      );
    });
  }
  render(volume(1));
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  return { add, dismiss, render };
}

it.each([320, 390, 1440])(
  "browses by keyboard without leaving the spread or planning at %i",
  async (width) => {
    await page.viewport(width, 844);
    const { add, dismiss } = mount();
    await first.click();
    await expect.element(next, { timeout: 550 }).toBeVisible();
    const dialog = story.element();
    const entries = history.length;
    await expect.element(previous).toHaveAttribute("aria-disabled", "true");
    await expect
      .element(story.getByRole("status", { name: "Volume 1, story 1 of 3" }))
      .toBeVisible();
    for (const button of [next, previous]) {
      const rect = button.element().getBoundingClientRect();
      expect(rect.width).toBeGreaterThanOrEqual(44);
      expect(rect.height).toBeGreaterThanOrEqual(44);
    }
    next.element().focus();
    await userEvent.keyboard("{Enter>3/}");
    await expect
      .element(story.getByRole("heading", { name: "Volume 2" }), { timeout: 700 })
      .toBeVisible();
    expect(story.element()).toBe(dialog);
    await expect.element(next).toHaveFocus();
    expect(location.hash).toBe("#anime-2");
    expect(history.length).toBe(entries);
    expect(dialog.textContent).toContain("Reason 2");
    expect(dialog.textContent).toContain("82% on AniList");
    expect(dialog.querySelector("iframe")).toBeNull();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(next).toHaveAttribute("aria-disabled", "true");
    await expect
      .element(story.getByRole("link", { name: "Open show" }))
      .toHaveAttribute("href", "/show/30");
    await userEvent.keyboard("{ArrowRight}{ArrowLeft}");
    await expect.element(previous).toHaveFocus();
    await userEvent.keyboard("{Home}");
    await expect.element(story.getByRole("heading", { name: "Volume 1" })).toBeVisible();
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    await next.click();
    await userEvent.keyboard("{Escape}");
    await expect.element(story).not.toBeInTheDocument();
    await expect.element(first).toHaveFocus();
    expect(location.hash).toBe("");
    expect(add).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
  },
);

it.each([320, 390, 1440])(
  "keeps both arrow targets still across story numbers at %i",
  async (width) => {
    await page.viewport(width, 844);
    mount(undefined, 10);
    await page.getByRole("button", { name: "Show more upcoming titles" }).click();
    await page.getByRole("link", { name: "Volume 5", exact: true }).click();
    await expect.element(next).toBeVisible();
    await document.fonts.ready;
    const targets = () =>
      [previous, next].map((button) => {
        const { x, y, width, height } = button.element().getBoundingClientRect();
        return { x, y, width, height };
      });
    const initial = targets();
    next.element().focus();
    for (const [key, position] of [
      ["ArrowRight", 2],
      ["End", 10],
      ["Home", 1],
    ] as const) {
      await userEvent.keyboard("{" + key + "}");
      const name = "Volume " + String(position + 4) + ", story " + String(position) + " of 10";
      await expect.element(story.getByRole("status", { name })).toBeVisible();
      expect.soft(targets()).toEqual(initial);
      expect(story.element().scrollWidth).toBeLessThanOrEqual(story.element().clientWidth);
    }
  },
);

it.each([320, 390, 1440])(
  "separates trailer playback from retrying details at %i",
  async (width) => {
    await page.viewport(width, 844);
    mount(vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(details));
    await first.click();
    const error = story.getByRole("alert");
    await expect.element(error).toBeVisible();
    await document.fonts.ready;
    const trailer = story.getByRole("button", { name: "Play trailer" }).element();
    const gap =
      error.element().getBoundingClientRect().top - trailer.getBoundingClientRect().bottom;
    expect(gap).toBeGreaterThanOrEqual(12);
    await story.getByRole("button", { name: "Retry details" }).click();
    await expect.element(story.getByText("A hidden harbor.")).toBeVisible();
    expect(story.element().querySelector("iframe")).toBeNull();
  },
);

it("keeps a direct-link close on this page and bounds navigation to visible upcoming titles", async () => {
  history.replaceState(null, "", "#anime-6");
  mount();
  await expect.element(next, { timeout: 500 }).toBeVisible();
  await previous.click();
  await expect.element(story.getByRole("heading", { name: "Volume 5" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(story).not.toBeInTheDocument();
  expect(location.pathname).toBe(new URL(original).pathname);
  await page.getByLabelText("Streaming service").selectOptions("Studio");
  await page.getByRole("link", { name: "Volume 6", exact: true }).click();
  await expect.element(previous).toHaveAttribute("aria-disabled", "true");
  expect(story.element().textContent).not.toContain("Volume 5");
  await expect.element(next).toHaveAccessibleDescription(/Volume 7/);
  next.element().focus();
  await userEvent.keyboard("{End}");
  await expect.element(story.getByRole("heading", { name: "Volume 11" })).toBeVisible();
  expect(story.element().textContent).not.toContain("Volume 12");
  await expect.element(previous).toHaveAccessibleDescription(/Volume 10/);
  history.back();
  await expect.element(story, { timeout: 900 }).not.toBeInTheDocument();
  await expect.element(page.getByRole("link", { name: "Volume 6", exact: true })).toHaveFocus();
});

it("skips dismissed volumes and leaves a single title alone", async () => {
  mount();
  await page.getByRole("button", { name: "Not interested in Volume 2" }).click();
  await first.click();
  await expect.element(next, { timeout: 500 }).toBeVisible();
  await next.click();
  await expect.element(story.getByRole("heading", { name: "Volume 3" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await page.getByRole("link", { name: "Volume 4", exact: true }).click();
  await expect.element(story.getByRole("heading", { name: "Volume 4" })).toBeVisible();
  await expect.element(next).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
});

const details: Details = {
  title: "Volume 1",
  original: "Volume 1",
  overview: "A hidden harbor.",
  genres: [],
  status: "Ended",
  poster: null,
  backdrop: null,
  year: null,
  seasons: 1,
  episodes: 12,
  inLibrary: false,
};
it("plans only the selected story even when an earlier request returns late", async () => {
  let resolve!: (value: Details) => void;
  const late = new Promise<Details>((done) => {
    resolve = done;
  });
  const read = vi.fn((id: number) =>
    id === 10
      ? late
      : Promise.resolve({
          ...details,
          title: "Volume 2",
          original: "Volume 2",
          overview: "A distant sea.",
        }),
  );
  const { add } = mount(read);
  await first.click();
  await next.click();
  await expect.element(story.getByText("A distant sea.")).toBeVisible();
  resolve({ ...details, inLibrary: true });
  await late;
  expect(read.mock.calls).toEqual([[10], [20]]);
  await story.getByRole("button", { name: "Plan series" }).click();
  await expect.element(story).not.toBeInTheDocument();
  expect(add.mock.calls).toEqual([[20, 2]]);
});

it("clears the old story when a direct hash opens the same index on another shelf", async () => {
  mount((id) => (id === 10 ? Promise.resolve(details) : new Promise<Details>(() => undefined)));
  await first.click();
  await expect.element(story.getByText("A hidden harbor.")).toBeVisible();
  location.replace("#anime-5");
  await expect.element(story.getByRole("heading", { name: "Volume 5" })).toBeVisible();
  expect(story.element().textContent).not.toContain("A hidden harbor.");
  await expect.element(story.getByText("Opening the story…")).toBeVisible();
});

it("reserves the streaming dialog's keys and holds the story under it", async () => {
  mount();
  await first.click();
  await story.getByRole("button", { name: "Where to watch Volume 1" }).click();
  await expect
    .element(page.getByText("Availability unconfirmed. No listings in your region."))
    .toBeVisible();
  await userEvent.keyboard("{ArrowRight}{Escape}");
  await expect.element(next, { timeout: 700 }).toBeVisible();
  expect(location.hash).toBe("#anime-1");
  await userEvent.keyboard("{Escape}");
  await expect.element(story).not.toBeInTheDocument();
});

function longStory() {
  return Promise.resolve({ ...details, overview: "A hidden harbor. ".repeat(150) });
}

async function readLowerOnPage() {
  await expect.element(story.getByText(/A hidden harbor/)).toBeVisible();
  const plan = story.getByRole("button", { name: "Plan series" });
  await expect.element(plan).toBeVisible();
  plan.element().focus({ preventScroll: true });
  const dialog = story.element();
  dialog.scrollTop = 400;
  expect(dialog.scrollTop).toBe(400);
  return { dialog, plan };
}

it("starts a new release at the top with focus inside the spread across matching shelf positions", async () => {
  await page.viewport(390, 844);
  mount(longStory);
  await first.click();
  const { dialog } = await readLowerOnPage();
  location.replace("#anime-5");
  await expect.element(story.getByRole("heading", { name: "Volume 5" })).toBeVisible();
  expect.soft(dialog.scrollTop).toBe(0);
  expect(document.activeElement).toBe(
    story.getByRole("button", { name: "Close", exact: true }).element(),
  );
  await userEvent.keyboard("{Escape}");
  await expect.element(story).not.toBeInTheDocument();
  await expect.element(first).toHaveFocus();
});

it("leaves the reader in place when a pending earlier dismissal renumbers the shelf", async () => {
  await page.viewport(390, 844);
  let finish!: () => void;
  const { dismiss } = mount(longStory);
  dismiss.mockReturnValueOnce(
    new Promise<void>((done) => {
      finish = done;
    }),
  );
  await page.getByRole("button", { name: "Not interested in Volume 1" }).click();
  await page.getByRole("link", { name: "Volume 2", exact: true }).click();
  const { dialog, plan } = await readLowerOnPage();
  finish();
  await expect.element(story.getByRole("status", { name: "Volume 2, story 1 of 2" })).toBeVisible();
  expect.soft(dialog.scrollTop).toBe(400);
  expect(document.activeElement).toBe(plan.element());
  await userEvent.keyboard("{Escape}");
  await expect.element(story).not.toBeInTheDocument();
});

it.each(["surviving title", "moved focus"])(
  "respects %s if the original opener disappeared",
  async (scenario) => {
    let finish!: () => void;
    const { dismiss } = mount();
    dismiss.mockReturnValueOnce(
      new Promise<void>((done) => {
        finish = done;
      }),
    );
    await page.getByRole("button", { name: "Not interested in Volume 1" }).click();
    await first.click();
    await next.click();
    await expect.element(story.getByRole("heading", { name: "Volume 2" })).toBeVisible();
    finish();
    await expect
      .element(story.getByRole("status", { name: "Volume 2, story 1 of 2" }))
      .toBeVisible();
    const el = story.element();
    // React can restore the filter after a transient focus jump during unmount.
    const returned = vi.fn();
    document.getElementById("pick-2")?.addEventListener("focus", returned);
    if (scenario === "moved focus") {
      if (!(el instanceof HTMLDialogElement)) throw Error("Missing preview dialog");
      el.close();
      page.getByLabelText("Streaming service").element().focus();
      location.replace("#");
    } else await userEvent.keyboard("{Escape}");
    await expect.poll(() => el.isConnected, { timeout: 800 }).toBe(false);
    const expected =
      scenario === "moved focus"
        ? page.getByLabelText("Streaming service")
        : page.getByRole("link", { name: "Volume 2", exact: true });
    await expect.element(expected, { timeout: 550 }).toHaveFocus();
    expect(returned).toHaveBeenCalledTimes(scenario === "moved focus" ? 0 : 1);
  },
);

function gesture(type: string, x: number, y = 115, fingers = 1) {
  const target = story.element().querySelector(".story-plate");
  if (!target) throw Error("Missing story artwork");
  const touches = Array.from(
    { length: fingers },
    (_, identifier) => new Touch({ target, identifier, clientX: x, clientY: y }),
  );
  const event = new TouchEvent(type, {
    bubbles: true,
    cancelable: true,
    touches: type === "touchend" ? [] : touches,
    changedTouches: touches,
  });
  expect(target.dispatchEvent(event)).toBe(true);
}

it("reserves browser edges and measures a story turn against the art on a wide screen", async () => {
  await page.viewport(800, 844);
  mount();
  await page.getByRole("link", { name: "Volume 2", exact: true }).click();
  await expect.element(next).toBeVisible();
  function pull(from: number, dx: number, dy = 0) {
    gesture("touchstart", from);
    gesture("touchmove", from + dx);
    gesture("touchend", from + dx, 115 + dy);
  }
  pull(31, 120);
  pull(32, 120, -80);
  expect(location.hash).toBe("#anime-2");
  pull(32, 80);
  expect(location.hash).toBe("#anime-1");
});

it("accepts a horizontal turn after a small diagonal start but respects a vertical start", async () => {
  await page.viewport(390, 844);
  mount();
  await page.getByRole("link", { name: "Volume 2", exact: true }).click();
  await expect.element(next).toBeVisible();
  // A short vertical move, a reversal and a sustained diagonal all cancel.
  for (const [x, y] of [
    [195, 132],
    [208, 115],
    [165, 140],
  ] as const) {
    gesture("touchstart", 195);
    gesture("touchmove", x, y);
    gesture("touchmove", 65, 125);
    gesture("touchend", 65, 125);
    expect(location.hash).toBe("#anime-2");
  }
  gesture("touchstart", 195);
  gesture("touchmove", 182, 125);
  gesture("touchmove", 65, 125);
  gesture("touchend", 65, 125);
  expect(location.hash).toBe("#anime-3");
});

it("allows scale rounding during a turn but reserves zoomed gestures for the browser", async () => {
  await page.viewport(390, 844);
  mount();
  await first.click();
  await expect.element(next).toBeVisible();
  const view = window.visualViewport;
  if (!view) throw Error("Missing visual viewport");
  const scale = vi.spyOn(view, "scale", "get");
  try {
    for (const [start, end] of [
      [1.01, 1],
      [1, 1.01],
    ] as const) {
      scale.mockReturnValue(start);
      gesture("touchstart", 195);
      gesture("touchmove", 65);
      scale.mockReturnValue(end);
      gesture("touchend", 65);
      expect(location.hash).toBe("#anime-1");
    }
    scale.mockReturnValue(1.0000001192092896);
    gesture("touchstart", 195);
    gesture("touchmove", 65);
    gesture("touchend", 65);
    expect(location.hash).toBe("#anime-2");
  } finally {
    scale.mockRestore();
  }
});

it("turns only on a deliberate flick across the art and shares the arrow controls' history", async () => {
  await page.viewport(390, 844);
  const { add, dismiss } = mount();
  await first.click();
  await expect.element(next).toBeVisible();
  const entries = history.length;
  for (const attempt of ["edge", "cancel", "vertical", "reverse", "pinch", "short", "boundary"]) {
    gesture("touchstart", attempt === "edge" ? 375 : 245);
    if (attempt === "vertical") gesture("touchmove", 238, 189);
    if (attempt === "reverse") gesture("touchmove", 295);
    gesture("touchmove", attempt === "boundary" ? 340 : 162, 115, attempt === "pinch" ? 2 : 1);
    if (attempt === "cancel") gesture("touchcancel", 150);
    gesture("touchend", attempt === "short" ? 235 : attempt === "boundary" ? 350 : 86);
    expect(location.hash).toBe("#anime-1");
  }
  gesture("touchstart", 268);
  gesture("touchmove", 155);
  expect(location.hash).toBe("#anime-1");
  gesture("touchend", 97);
  await expect
    .element(story.getByRole("heading", { name: "Volume 2" }), { timeout: 700 })
    .toBeVisible();
  await expect.element(next).toHaveFocus();
  gesture("touchstart", 77);
  gesture("touchmove", 151);
  gesture("touchend", 276);
  await expect.element(story.getByRole("heading", { name: "Volume 1" })).toBeVisible();
  await expect.element(previous).toHaveFocus();
  expect(history.length).toBe(entries);
  expect(add).not.toHaveBeenCalled();
  expect(dismiss).not.toHaveBeenCalled();
  history.back();
  await expect.element(story).not.toBeInTheDocument();
  await expect.element(first).toHaveFocus();
});

it("returns to the story opener when browser Back closes nested viewing options", async () => {
  mount();
  await first.click();
  await story.getByRole("button", { name: "Where to watch Volume 1" }).click();
  await expect
    .element(page.getByText("Availability unconfirmed. No listings in your region."))
    .toBeVisible();
  history.back();
  await expect.element(story).not.toBeInTheDocument();
  await expect.element(first, { timeout: 550 }).toHaveFocus();
});

it("keeps a keyboard reader at the details through a delayed retry", async () => {
  let finish!: (info: Details) => void;
  mount(
    vi
      .fn()
      .mockRejectedValueOnce(Error("Offline"))
      .mockReturnValueOnce(
        new Promise<Details>((resolve) => {
          finish = resolve;
        }),
      ),
  );
  await first.click();
  const retry = story.getByRole("button", { name: "Retry details" });
  await expect.element(retry).toBeVisible();
  retry.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(story.getByText("Opening the story…")).toBeVisible();
  const region = story.getByRole("region", { name: "Series details" });
  await expect.element(region, { timeout: 500 }).toHaveFocus();
  finish(details);
  await expect.element(story.getByText("A hidden harbor.")).toBeVisible();
  await expect.element(region).toHaveFocus();
  expect(region.element().getAnimations({ subtree: true }).length).toBeGreaterThan(0);
});

it("a delayed hide keeps the story readable and a single Back returns to a visible pick", async () => {
  let finish!: () => void;
  const { dismiss, add } = mount(longStory);
  dismiss.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await page.getByRole("button", { name: "Not interested in Volume 1" }).click();
  await first.click();
  await expect.element(story.getByText(/A hidden harbor/)).toBeVisible();
  finish();
  await expect.element(story.getByText("Hidden from Discover"), { timeout: 650 }).toBeVisible();
  await expect.element(story.getByRole("button", { name: "Plan series" })).not.toBeInTheDocument();
  expect(location.hash).toBe("#anime-1");
  expect(story.getByText("Hidden from Discover").element().getAnimations().length).toBeGreaterThan(
    0,
  );
  history.back();
  await expect.element(story).not.toBeInTheDocument();
  expect(location.hash).toBe("");
  await expect.element(page.getByRole("link", { name: "Volume 2", exact: true })).toHaveFocus();
  expect(add).not.toHaveBeenCalled();
});

it("keeps the next page available if a hide finishes on the middle story", async () => {
  let finish!: () => void;
  const { dismiss } = mount();
  dismiss.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await page.getByRole("button", { name: "Not interested in Volume 2" }).click();
  await page.getByRole("link", { name: "Volume 2", exact: true }).click();
  await expect.element(next).toBeEnabled();
  next.element().focus();
  finish();
  await expect.element(story.getByText("Hidden from Discover")).toBeVisible();
  await expect.element(next, { timeout: 600 }).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(story.getByRole("heading", { name: "Volume 3" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("link", { name: "Volume 3", exact: true })).toHaveFocus();
});

it.each([true, false])(
  "returns a disappearing guide key to Close only when focused (%s)",
  async (follow) => {
    let finish!: () => void;
    const { dismiss } = mount(undefined, 2);
    dismiss.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    await page.getByRole("button", { name: "Not interested in Volume 5" }).click();
    await page.getByRole("link", { name: "Volume 5", exact: true }).click();
    await next.click();
    await expect.element(story.getByRole("heading", { name: "Volume 6" })).toBeVisible();
    await expect.element(next).toHaveFocus();
    const plan = story.getByRole("button", { name: "Plan series" });
    if (!follow) plan.element().focus();
    finish();
    await expect.element(next).not.toBeInTheDocument();
    await expect
      .element(follow ? story.getByRole("button", { name: "Close", exact: true }) : plan, {
        timeout: 500,
      })
      .toHaveFocus();
  },
);

it.each([320, 390, 1440])(
  "lets a reader inspect and turn to either named neighbor at %i",
  async (width) => {
    await page.viewport(width, 844);
    const { add, dismiss } = mount();
    await first.click();
    await expect.element(next).toBeVisible();
    const depth = history.length;
    const edge = (title: string) => story.getByText(title, { exact: true });
    const second = edge("Volume 2");
    await expect.element(second, { timeout: 500 }).toBeVisible();
    await expect.element(next, { timeout: 500 }).toHaveAccessibleDescription(/Volume 2/);
    expect(edge("Volume 3").all()).toHaveLength(0);
    await second.click();
    await expect.element(next).toHaveFocus();
    await expect.element(previous, { timeout: 500 }).toHaveAccessibleDescription(/Volume 1/);
    await expect.element(next, { timeout: 500 }).toHaveAccessibleDescription(/Volume 3/);
    for (const title of ["Volume 1", "Volume 3"]) {
      const binding = edge(title).element().closest("label");
      if (!binding) throw Error("Missing neighboring spine");
      const box = binding.getBoundingClientRect();
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(
        binding.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
      ).toBe(true);
    }
    await edge("Volume 1").click();
    await expect.element(previous).toHaveFocus();
    expect(location.hash).toBe("#anime-1");
    expect(history.length).toBe(depth);
    expect(add).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await expect.element(first).toHaveFocus();
  },
);

it("cancels a paper turn if the title being uncovered disappears before release", async () => {
  let finish!: () => void;
  const { dismiss } = mount();
  dismiss.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await page.getByRole("button", { name: "Not interested in Volume 2" }).click();
  await first.click();
  await expect.element(next).toBeVisible();
  gesture("touchstart", 265);
  gesture("touchmove", 150);
  finish();
  await expect.element(story.getByRole("status", { name: "Volume 1, story 1 of 2" })).toBeVisible();
  gesture("touchend", 120);
  expect(location.hash).toBe("#anime-1");
  expect(story.element().textContent).not.toContain("Volume 2");
  await expect.element(next, { timeout: 500 }).toHaveAccessibleDescription(/Volume 3/);
  await userEvent.keyboard("{Escape}");
});

it("keeps a two-word spine title readable on a short phone", async () => {
  await page.viewport(320, 568);
  const title = "Midnight Channel";
  mount(undefined, 8, { ...volume(2), title });
  await first.click();
  const label = story.getByText(title, { exact: true });
  await expect.element(label).toBeVisible();
  await document.fonts.ready;
  expect(label.element().scrollHeight).toBeLessThanOrEqual(label.element().clientHeight);
  expect(label.element().scrollWidth).toBeLessThanOrEqual(label.element().clientWidth);
  await userEvent.keyboard("{Escape}");
});

// Real touch on the header or named label. Removing the touched node can detach touchend
// from the plate and retarget a browser-generated click to the replacement.
it.each([
  ["key", 3],
  ["header", 3],
  ["headerDismiss", 3],
  ["tap", 3],
  ["pull", 3],
  ["pull", 2],
] as const)(
  "cancels a held turn %s when navigation or dismissal changes a shelf of %i",
  async (action, count) => {
    await page.viewport(390, 844);
    let finish!: () => void;
    const { dismiss, add } = mount(undefined, count);
    const keyboard = action === "key" || action === "header";
    if (!keyboard) {
      dismiss.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      );
      await page.getByRole("button", { name: "Not interested in Volume 6" }).click();
    }
    await page.getByRole("link", { name: "Volume 5", exact: true }).click();
    const label = story.getByText("Volume 6", { exact: true });
    await expect.element(label).toBeVisible();
    const spine = label.element().closest("label");
    const plate = spine?.parentElement;
    if (!spine || !plate) throw Error("Missing named binding");
    await Promise.allSettled(plate.getAnimations().map((a) => a.finished));
    const target = action.startsWith("header") ? next.element() : spine;
    const box = target.getBoundingClientRect();
    const frame = window.frameElement?.getBoundingClientRect();
    const x = (frame?.x ?? 0) + (box.x + box.width / 2) * (frame ? frame.width / innerWidth : 1);
    const y = (frame?.y ?? 0) + (box.y + box.height / 2) * (frame ? frame.height / innerHeight : 1);
    const browser = cdp();
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", dx = 0) =>
      browser.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x: x - dx, y, id: 1 }],
      });
    const began = vi.fn();
    target.addEventListener("touchstart", began);
    await browser.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      await touch("touchStart");
      expect(began).toHaveBeenCalledOnce();
      if (action === "pull") {
        await touch("touchMove", 125);
        await expect.poll(() => plate.dataset.pull).toBe("next");
      }
      if (keyboard) await userEvent.keyboard("{ArrowRight}");
      else finish();
      await expect.poll(() => spine.isConnected).toBe(false);
      if (keyboard)
        await expect.element(story.getByRole("heading", { name: "Volume 6" })).toBeVisible();
      await touch("touchEnd");
      await new Promise(requestAnimationFrame);
      expect(location.hash).toBe(keyboard ? "#anime-6" : "#anime-5");
      if (keyboard) await expect.element(next, { timeout: 300 }).toHaveFocus();
      expect(plate.dataset.pull).toBeUndefined();
      expect(plate.style.getPropertyValue("--curl")).toBe("");
      if (count === 3) {
        await touch("touchStart");
        await touch("touchEnd");
        await expect.element(story.getByRole("heading", { name: "Volume 7" })).toBeVisible();
      }
      expect(add).not.toHaveBeenCalled();
      history.back();
      await expect.element(story).not.toBeInTheDocument();
    } finally {
      await browser.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  },
);

it("turns to the top of the next story during a season reveal", async () => {
  await page.viewport(390, 480);
  mount(() =>
    Promise.resolve({
      ...details,
      seasons: 2,
      episodes: 24,
      overview: "A hidden harbor. ".repeat(20),
      seasonCounts: [
        { season: 1, episodes: 12 },
        { season: 2, episodes: 12 },
      ],
    }),
  );
  await first.click();
  const guide = story.getByText("Episodes by season");
  await expect.element(guide).toBeVisible();
  const sheet = story.element();
  const toggle = guide.element();
  const turn = next.element();
  if (!(toggle instanceof HTMLElement && turn instanceof HTMLButtonElement))
    throw new Error("Missing season disclosure or next story button");
  toggle.scrollIntoView({ block: "end" });
  const start = sheet.scrollTop;
  toggle.click();
  for (let i = 0; i < 12 && sheet.scrollTop === start; i++)
    await new Promise(requestAnimationFrame);
  expect(sheet.scrollTop).toBeGreaterThan(start);
  turn.click();
  await expect.element(story.getByRole("heading", { name: "Volume 2" })).toBeVisible();
  await new Promise(requestAnimationFrame);
  expect(sheet.scrollTop).toBe(0);
  await expect.element(next).toHaveFocus();
});

it("does not turn to a replacement title on Space release after dismissal", async () => {
  const { dismiss } = mount();
  let finish!: () => void;
  dismiss.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await page.getByRole("button", { name: "Not interested in Volume 2" }).click();
  await first.click();
  await expect.element(next).toHaveAccessibleDescription(/Volume 2/);
  next.element().focus();
  await userEvent.keyboard("{Space>}");
  finish();
  await expect.element(next).toHaveAccessibleDescription(/Volume 3/);
  await userEvent.keyboard("{/Space}");
  expect(location.hash).toBe("#anime-1");
  await userEvent.keyboard(" ");
  await expect.element(story.getByRole("heading", { name: "Volume 3" })).toBeVisible();
});

it("drops the old guide and membership when the same release is remapped to another show", async () => {
  let resolve!: (info: Details) => void;
  const loading = new Promise<Details>((done) => {
    resolve = done;
  });
  const read = vi.fn((id: number) =>
    id === 10 ? Promise.resolve({ ...details, inLibrary: true }) : loading,
  );
  const { render } = mount(read);
  await first.click();
  const open = story.getByRole("link", { name: "Open show" });
  await expect.element(open).toHaveAttribute("href", "/show/10");
  open.element().focus();
  const dialog = story.element();
  render({ ...volume(1), tmdbId: 61 });
  expect(story.element()).toBe(dialog);
  expect(open.all()).toHaveLength(0);
  expect(dialog.textContent).not.toContain("A hidden harbor.");
  expect(dialog.textContent).toContain("Opening the story…");
  await expect.element(story.getByRole("button", { name: "Close", exact: true })).toHaveFocus();
  resolve({ ...details, overview: "An inland sea." });
  await expect.element(story.getByText("An inland sea.")).toBeVisible();
  await expect.element(story.getByRole("button", { name: "Plan series" })).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await expect.element(first).toHaveFocus();
});

it.each(["card", "details"])(
  "activates Open show by keyboard with membership from %s",
  async (source) => {
    await page.viewport(360, 800);
    const fromCard = source === "card";
    const { add, dismiss } = mount(() =>
      fromCard
        ? Promise.reject(new Error("offline"))
        : Promise.resolve({ ...details, inLibrary: true }),
    );
    const previousSize = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "200%";
    try {
      await first.click();
      if (fromCard) {
        await userEvent.keyboard("{End}");
        await expect
          .element(story.getByRole("button", { name: "Retry details" }), { timeout: 1000 })
          .toBeVisible();
      }
      const destination = fromCard ? "/show/30" : "/show/10";
      const open = story.getByRole("link", { name: "Open show" });
      await expect.element(open).toHaveAttribute("href", destination);
      await document.fonts.ready;
      const close = story.getByRole("button", { name: "Close", exact: true }).element();
      for (let i = 0; i < 2 && document.activeElement !== close; i++) await userEvent.tab();
      expect(document.activeElement).toBe(close);
      await userEvent.tab();
      expectFocusedLink(open.element(), destination);
      await expectNativeClick(open.element(), "Enter");
      expect(add).not.toHaveBeenCalled();
      expect(dismiss).not.toHaveBeenCalled();
    } finally {
      document.documentElement.style.fontSize = previousSize;
    }
  },
);

it.each([1, 12])(
  "returns from a reloaded story to its visible place in Discover · %i",
  async (id) => {
    history.replaceState(null, "", "#anime-" + String(id));
    mount();
    await expect.element(story).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(story).not.toBeInTheDocument();
    const target = id === 1 ? first : page.getByRole("heading", { name: "Upcoming", exact: true });
    await expect.element(target, { timeout: 700 }).toHaveFocus();
  },
);

it("carries the lifted sheet into the turn and starts a fresh one on an arrow press", async () => {
  await page.viewport(360, 800);
  mount();
  await first.click();
  await expect.element(next).toBeVisible();
  const turnStart = () => {
    const curl = story.element().querySelector(".story-curl");
    if (!curl) throw Error("Missing sheet");
    const [animation] = curl.getAnimations({ subtree: true });
    if (!animation) throw Error("Missing page turn");
    animation.pause();
    animation.currentTime = 0;
    return new DOMMatrix(getComputedStyle(curl, "::before").transform).m41;
  };
  gesture("touchstart", 268);
  gesture("touchmove", 94);
  gesture("touchend", 94);
  await expect.element(story.getByRole("heading", { name: "Volume 2" })).toBeVisible();
  const plate = story.element().querySelector(".story-plate");
  if (!plate) throw Error("Missing artwork");
  expect(turnStart()).toBeCloseTo(plate.clientWidth - 174, 0);
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(story.getByRole("heading", { name: "Volume 1" })).toBeVisible();
  expect(turnStart()).toBeCloseTo(0, 0);
});
