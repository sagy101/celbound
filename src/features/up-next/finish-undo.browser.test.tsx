import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount } from "../show/components/catalog-fixture";
import { WatchFeedback } from "../show/components/watch-feedback";
import { LastEpisode } from "./queue-fixture";
import "../../ui/tokens.css";

it.each([
  [568, 320, 2, true],
  [480, 320, 2, false],
  [568, 320, 1, false],
  [640, 320, 2, true],
  [640, 360, 2, false],
  [568, 481, 2, false],
  [568, 481, 1, false],
  [800, 600, 2, false],
  [320, 568, 1, false],
  [320, 568, 2, false],
  [320, 568, 2, true],
  [390, 620, 1.5, false],
  [568, 700, 2, false],
  [320, 680, 2, false],
  [320, 680, 2, true],
  [390, 620, 2, false],
  [390, 844, 1, false],
  [390, 844, 1, true],
  [390, 844, 2, false],
  [390, 844, 2, true],
] as const)(
  "keeps keyboard focus visible when the final series leaves and returns at %i × %i, %fx text, week %s",
  async (width, height, scale, week) => {
    await page.viewport(width, height);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = String(scale * 100) + "%";
    const cleanup = mount(
      <Shell path="/" date="2026-12-14">
        <WatchFeedback>
          <LastEpisode titles={["Almond"]} week={week} />
        </WatchFeedback>
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const tick = page.getByRole("button", { name: /Mark Almond/ });
      tick.element().focus();
      await userEvent.keyboard("{Enter}");
      const empty = page.getByRole("heading", { name: "You’re caught up" });
      await expect.element(empty).toHaveFocus();
      const rect = empty.element().getBoundingClientRect();
      const undo = page.getByRole("button", { name: "Undo" });
      const receipt = undo.element().closest(".undo-toast");
      if (!receipt) throw Error("Missing receipt");
      expect.soft(rect.top).toBeGreaterThanOrEqual(0);
      expect.soft(rect.bottom).toBeLessThan(receipt.getBoundingClientRect().top);
      if (week) {
        undo.element().focus();
      } else {
        await userEvent.tab();
        const library = page.getByRole("link", { name: "Browse Library" });
        await expect.element(library).toHaveFocus();
        const bounds = library.element().getBoundingClientRect();
        expect.soft(bounds.top).toBeGreaterThanOrEqual(0);
        expect.soft(bounds.bottom).toBeLessThan(receipt.getBoundingClientRect().top);
        await userEvent.tab();
        await expect.element(undo).toHaveFocus();
      }
      await userEvent.keyboard("{Enter}");
      await expect.element(tick, { timeout: 500 }).toHaveFocus();
      const box = tick.element().getBoundingClientRect();
      for (const y of [box.top + 1, box.y + box.height / 2, box.bottom - 1]) {
        expect(tick.element().contains(document.elementFromPoint(box.x + box.width / 2, y))).toBe(
          true,
        );
      }
    } finally {
      document.documentElement.style.fontSize = original;
      cleanup();
    }
  },
);

it.each([
  ["tap", 360, 800, "Day Break"],
  ["keyboard", 360, 800, "Day Break"],
  [
    "tap",
    390,
    680,
    "The Last Train out of the City Beyond the Forest, Where Every Clock Stopped at the Same Time on the First Morning of Winter",
  ],
] as const)(
  "keeps Watch reachable through a quick %s Undo at %i × %i",
  async (trigger, width, height, successor) => {
    await page.viewport(width, height);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "200%";
    // A busy browser can return from the click after a timed restore has already finished.
    let confirmRestore!: () => void;
    const restoreHold = new Promise<void>((resolve) => {
      confirmRestore = resolve;
    });
    const cleanup = mount(
      <Shell path="/" date="2026-12-14">
        <WatchFeedback>
          <LastEpisode
            titles={[
              "The Last Overnight Train to the City Beyond the Endless Sea and Home Again",
              successor,
            ]}
            week={false}
            restoreHold={restoreHold}
          />
        </WatchFeedback>
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const watch = page.getByRole("button", { name: /Mark The Last Overnight/ });
      await watch.click();
      const undo = page.getByRole("button", { name: "Undo" });
      await expect.element(undo).toBeVisible();
      const nextTick = page.getByRole("button", { name: "Mark " + successor, exact: false });
      expect.soft(nextTick.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
      const title = page.getByRole("link", { name: successor }).element().getBoundingClientRect();
      const receipt = undo.element().closest(".undo-toast");
      if (!receipt) throw Error("Missing receipt");
      expect(title.bottom).toBeLessThanOrEqual(receipt.getBoundingClientRect().top);
      if (trigger === "tap") await undo.click();
      else {
        await userEvent.tab();
        await expect.element(undo).toHaveFocus();
        await userEvent.keyboard("{Enter}");
      }
      await expect.element(page.getByText("Undoing watch change…")).toBeVisible();
      confirmRestore();
      await expect.element(watch).toBeVisible();
      if (trigger === "keyboard") await expect.element(watch, { timeout: 500 }).toHaveFocus();
      const box = watch.element().getBoundingClientRect();
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(
        watch
          .element()
          .contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
      ).toBe(true);
    } finally {
      document.documentElement.style.fontSize = original;
      cleanup();
    }
  },
);

it("keeps Watch tappable when a very long next title cannot fit above Undo", async () => {
  await page.viewport(390, 620);
  const original = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  const successor =
    "A Ticket for the Last Train Before the City Slips Into the Sea, and Other Stories from the Traveller Who Learned to Turn Back Time";
  const cleanup = mount(
    <Shell path="/" date="2026-12-14">
      <WatchFeedback>
        <LastEpisode
          titles={[
            "The Last Overnight Train to the City Beyond the Endless Sea and Home Again",
            successor,
          ]}
          week={false}
        />
      </WatchFeedback>
    </Shell>,
  );
  try {
    await document.fonts.ready;
    const watch = page.getByRole("button", { name: /Mark The Last Overnight/ });
    await watch.click();
    const undo = page.getByRole("button", { name: "Undo" });
    await expect.element(undo).toBeEnabled();
    const next = page.getByRole("button", { name: /Mark A Ticket/ }).element();
    const box = next.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(0);
    for (const y of [box.top + 4, box.y + box.height / 2, box.bottom - 4]) {
      expect(next.contains(document.elementFromPoint(box.x + box.width / 2, y))).toBe(true);
    }
    await undo.click();
    await expect.element(watch).toBeEnabled();
  } finally {
    document.documentElement.style.fontSize = original;
    cleanup();
  }
});

it.each([
  [320, 568],
  [480, 320],
  [512, 320],
  [640, 320],
  [568, 481],
] as const)(
  "keeps Browse Library above Undo on the first frame of a delayed save at %i × %i",
  checkLibraryFocus,
);

async function checkLibraryFocus(width: number, height: number) {
  await page.viewport(width, height);
  const original = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  let confirm!: () => void;
  const saveHold = new Promise<void>((resolve) => {
    confirm = resolve;
  });
  const cleanup = mount(
    <Shell path="/" date="2026-12-14">
      <WatchFeedback>
        <LastEpisode titles={["Almond"]} week={false} saveHold={saveHold} />
      </WatchFeedback>
    </Shell>,
  );
  const events = new AbortController();
  try {
    await document.fonts.ready;
    page
      .getByRole("button", { name: /Mark Almond/ })
      .element()
      .focus();
    await userEvent.keyboard("{Enter}");
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    // Advance in the same frame as the heading receives focus, before resize delivery.
    const focused = new Promise<void>((resolve) => {
      document.addEventListener(
        "focusin",
        (event) => {
          if (event.target instanceof HTMLHeadingElement) resolve();
        },
        { signal: events.signal },
      );
    });
    confirm();
    await focused;
    const library = page.getByRole("link", { name: "Browse Library" }).element();
    library.focus();
    const receipt = page.getByRole("button", { name: "Undo" }).element().closest(".undo-toast");
    if (!receipt) throw Error("Missing receipt");
    expect(document.activeElement).toBe(library);
    const bounds = library.getBoundingClientRect();
    const edge = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + 1);
    expect(library.contains(edge)).toBe(true);
    const style = getComputedStyle(library);
    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    expect(bounds.top - ring).toBeGreaterThanOrEqual(0);
    expect(bounds.bottom + ring).toBeLessThan(receipt.getBoundingClientRect().top);
  } finally {
    events.abort();
    document.documentElement.style.fontSize = original;
    cleanup();
  }
}
