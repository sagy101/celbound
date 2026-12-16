import { useState, type ReactNode } from "react";
import { undoNotice } from "../undo-message";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { Shell } from "../../../ui/shell";
import { mount, series } from "./catalog-fixture";
import { ShowPage } from "./ShowPage";
import type { ShowAction, ShowChangeResult } from "./show-actions";
import { useWatchFeedback, WatchFeedback } from "./watch-feedback";
import "../../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
});

it.each([
  [320, "completed", "Series completed"],
  [390, "caught-up", "Caught up"],
  [1440, "completed", "Series completed"],
] as const)(
  "shows one reversible %s px receipt for a confirmed %s episode",
  async (width, milestone, label) => {
    await page.viewport(width, width === 320 ? 568 : 844);
    const title = "The Last Overnight Train to the City Beyond the Endless Sea";
    const change = vi
      .fn<(action: ShowAction) => Promise<ShowChangeResult>>()
      .mockResolvedValueOnce({ undoToken: "single", milestone })
      .mockResolvedValueOnce({ undo: { restored: 1, skipped: 0 } })
      .mockResolvedValueOnce({ undoToken: null, milestone: null });
    cleanup = mount(<ShowPage show={series(title)} onChange={change} />);
    const mark = page.getByRole("button", { name: "Mark S01E02 watched", exact: true });
    await mark.click();
    await document.fonts.ready;
    const status = page.getByRole("status").element();
    expect(status.textContent).toContain(label);
    expect(status.textContent).toContain(title);
    expect(status.textContent).toContain("Episode marked watched");
    expect(status.querySelector('[aria-hidden="true"]')).not.toBeNull();
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const box = undo.element().getBoundingClientRect();
    expect(box.right).toBeLessThanOrEqual(width);
    expect(
      undo
        .element()
        .contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
    ).toBe(true);
    await undo.click();
    expect(change).toHaveBeenLastCalledWith({ kind: "restore", token: "single" });
    await expect.element(page.getByRole("status")).toHaveTextContent("Watch history restored");
    expect(status.textContent).not.toContain(label);
    await mark.click();
    await expect.element(page.getByRole("status")).toHaveTextContent("Watch status unchanged.");
    expect(undo.all()).toHaveLength(0);
  },
);

it.each([
  ["completed", "Series completed"],
  ["caught-up", "Caught up"],
] as const)(
  "plays the %s illustration once across another show's pending change",
  async (milestone, heading) => {
    let release!: (result: ShowChangeResult) => void;
    const held = new Promise<ShowChangeResult>((resolve) => {
      release = resolve;
    });
    const first = vi.fn<(action: ShowAction) => Promise<ShowChangeResult>>().mockReturnValue(held);
    const other = vi
      .fn<(action: ShowAction) => Promise<ShowChangeResult>>()
      .mockRejectedValue(new Error("Still offline"));
    cleanup = mount(
      <WatchFeedback>
        <ShowPage show={series("Snowfall")} onChange={first} />
        <ShowPage show={series("Moonlight", { tmdbId: 8 })} onChange={other} />
      </WatchFeedback>,
    );
    const mark = page.getByRole("button", { name: "Mark S01E02 watched", exact: true });
    await mark.nth(0).click();
    await expect.element(page.getByRole("status")).toHaveTextContent("Saving S01E02…");
    release({ undoToken: "saved", milestone });
    const saved = page.getByRole("status");
    await expect
      .element(saved, { timeout: 750 })
      .toHaveTextContent(heading + " Snowfall · Episode marked watched");
    const label = saved.element().textContent;
    const artwork = saved.element().querySelector('[aria-hidden="true"]');
    if (!artwork) throw Error("Missing milestone");
    const [movement] = artwork.getAnimations({ subtree: true });
    expect(movement).toBeDefined();
    expect(saved.element().parentElement?.getAnimations({ subtree: true })).toEqual([movement]);
    await mark.nth(1).click();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Moonlight · Still offline");
    expect(saved.element().textContent).toBe(label);
    expect(saved.element().querySelector('[aria-hidden="true"]')).toBe(artwork);
    for (const active of artwork.getAnimations({ subtree: true })) expect(active).toBe(movement);
    await expect.element(page.getByRole("button", { name: "Undo" })).toBeEnabled();
  },
);

it.each([320, 390])("keeps Undo in reach with double text at %i", async (width) => {
  await page.viewport(width, width === 320 ? 568 : 844);
  const style = document.documentElement.style;
  const original = style.fontSize;
  style.fontSize = "200%";
  const change = vi
    .fn<(action: ShowAction) => Promise<ShowChangeResult>>()
    .mockResolvedValue({ undoToken: "saved", milestone: "completed" });
  const title =
    width === 320
      ? "The Young Apprentice Who Got Lost on the Midnight Train to the Summer Station Across the Endless Ocean"
      : "Snowfall";
  cleanup = mount(
    <WatchFeedback>
      <ShowPage show={series(title)} onChange={change} />
      {width === 390 && <ShowPage show={series("Moonlight", { tmdbId: 8 })} onChange={change} />}
    </WatchFeedback>,
  );
  try {
    for (const button of page
      .getByRole("button", { name: "Mark S01E02 watched", exact: true })
      .all())
      await button.click();
    await document.fonts.ready;
    const undo = page.getByRole("button", { name: "Undo", exact: true }).all();
    expect(undo).toHaveLength(width === 320 ? 1 : 2);
    if (width === 390) {
      expect(undo[0]?.element()).toHaveAccessibleDescription(/Snowfall · Episode marked watched/);
      expect(undo[1]?.element()).toHaveAccessibleDescription(/Moonlight · Episode marked watched/);
    }
    expect(page.getByRole("status").first().element().textContent).toContain(title);
    for (const status of page.getByRole("status").all()) {
      const heading = status.getByText("Series completed").element();
      const lineHeight = Number.parseFloat(getComputedStyle(heading).lineHeight);
      expect.soft(heading.getBoundingClientRect().height).toBeLessThanOrEqual(2 * lineHeight + 1);
    }
    for (const locator of undo) {
      const button = locator.element();
      const rect = button.getBoundingClientRect();
      expect(rect.height).toBeGreaterThanOrEqual(44);
      for (const y of [rect.top + 2, rect.bottom - 2]) {
        expect
          .soft(button.contains(document.elementFromPoint(rect.x + rect.width / 2, y)))
          .toBe(true);
      }
    }
  } finally {
    style.fontSize = original;
  }
});

it.each([
  ["ordinary", null],
  ["completion", "completed"],
] as const)(
  "keeps Undo tappable while a long %s receipt scrolls at double text size",
  async (_, milestone) => {
    await page.viewport(320, 568);
    const style = document.documentElement.style;
    const original = style.fontSize;
    const undo = vi.fn<() => void>();
    const title =
      "An Unusually Long Night with the Last Railway on Its Way to the Moon and Back, Volume 001";
    function Save() {
      const { begin, finish } = useWatchFeedback();
      function save() {
        begin("/show/7", "Saving…", { kind: "episode", episodeId: 2, watched: true });
        finish("/show/7", {
          kind: "saved",
          message: title + " · S01E02 watched",
          markedWatched: true,
          milestone,
          undo,
        });
      }
      return <button onClick={save}>Watch</button>;
    }
    cleanup = mount(
      <WatchFeedback>
        <Save />
      </WatchFeedback>,
    );
    try {
      style.fontSize = "200%";
      await page.getByRole("button", { name: "Watch" }).click();
      await document.fonts.ready;
      const action = page.getByRole("button", { name: "Undo" });
      const button = action.element();
      const receipt = button.closest(".undo-toast");
      if (!receipt) throw Error("Missing receipt");
      expect(receipt.textContent).toContain(title);
      const words = page.getByText(/Volume 001/).element();
      const scroller = words.scrollHeight > words.clientHeight ? words : receipt;
      expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
      for (const offset of [0, 0.5, 1]) {
        const position = offset * (scroller.scrollHeight - scroller.clientHeight);
        scroller.scrollTop = position;
        expect(Math.abs(scroller.scrollTop - position)).toBeLessThanOrEqual(1);
        const rect = button.getBoundingClientRect();
        const bounds = scroller.getBoundingClientRect();
        const text = document.createRange();
        text.selectNodeContents(words);
        for (const line of text.getClientRects()) {
          if (line.bottom <= bounds.top || line.top >= bounds.bottom) continue;
          const overlap =
            line.right > rect.left && line.top < rect.bottom && line.bottom > rect.top;
          expect(overlap, "Undo covers the receipt").toBe(false);
        }
        expect(rect.height).toBeGreaterThanOrEqual(44);
        for (const y of [rect.top + 2, rect.bottom - 2]) {
          expect(button.contains(document.elementFromPoint(rect.x + rect.width / 2, y))).toBe(true);
        }
      }
      await action.click();
      expect(undo).toHaveBeenCalledTimes(1);
    } finally {
      style.fontSize = original;
    }
  },
);

function Reader({ children }: { children: ReactNode }) {
  const [path, setPath] = useState("/show/2");
  return (
    <WatchFeedback chapter={path}>
      {children}
      <button
        onClick={() => {
          setPath("/show/3");
        }}
      >
        Open
      </button>
    </WatchFeedback>
  );
}

it("leaves only the successful restore behind when moving to another chapter", async () => {
  function Receipts() {
    const { begin, finish } = useWatchFeedback();
    function save() {
      finish("done", { kind: "saved", ...undoNotice({ restored: 1, skipped: 0 }) });
      finish("conflict", { kind: "saved", ...undoNotice({ restored: 1, skipped: 2 }) });
      finish("next", { kind: "saved", message: "Episode marked watched", undo: vi.fn() });
      finish("error", { kind: "error", message: "Could not save", retry: vi.fn() });
      begin("pending", "Saving…", { kind: "other" });
    }
    return <button onClick={save}>Save</button>;
  }
  cleanup = mount(
    <Reader>
      <Receipts />
    </Reader>,
  );
  await page.getByRole("button", { name: "Save" }).click();
  const restored = page.getByText("Watch history restored", { exact: true });
  await expect.element(restored).toBeInTheDocument();
  await page.getByRole("button", { name: "Open" }).click();
  expect(restored.query()).toBeNull();
  expect(page.getByText(/kept newer changes/).query()).toBeInTheDocument();
  expect(page.getByText("Saving…").query()).toBeInTheDocument();
  expect(page.getByRole("button", { name: "Undo" }).query()).toBeInTheDocument();
  expect(page.getByRole("button", { name: "Retry" }).query()).toBeInTheDocument();
});

it("names the series on the surviving Undo when a restored notice leaves", async () => {
  function Receipts() {
    const { begin, finish } = useWatchFeedback();
    function save() {
      finish("/show/1", { kind: "saved", ...undoNotice({ restored: 1, skipped: 0 }) });
      begin("/show/2", "Saving…", { kind: "other" }, "Pine");
      finish("/show/2", { kind: "saved", message: "Episode marked watched", undo: vi.fn() });
    }
    return <button onClick={save}>Save</button>;
  }
  cleanup = mount(
    <Reader>
      <Receipts />
    </Reader>,
  );
  await page.getByRole("button", { name: "Save" }).click();
  const caption = page.getByText("Pine · Episode marked watched");
  await expect.element(caption).toBeInTheDocument();
  await page.getByRole("button", { name: "Open" }).click();
  expect(caption.query()).toBeInTheDocument();
  expect(page.getByRole("button", { name: "Undo" }).element()).toHaveAccessibleDescription(
    "Pine · Episode marked watched",
  );
});

it("counts successful repeated Undos while keeping conflicts and other Undo controls separate", async () => {
  function Receipts() {
    const { finish } = useWatchFeedback();
    function save() {
      finish("one", { kind: "saved", ...undoNotice({ restored: 1, skipped: 0 }) });
      finish("conflict", { kind: "saved", ...undoNotice({ restored: 1, skipped: 2 }) });
      finish("next", { kind: "saved", message: "Episode marked watched", undo: vi.fn() });
      finish("two", { kind: "saved", ...undoNotice({ restored: 4, skipped: 0 }) });
      finish("three", { kind: "saved", ...undoNotice({ restored: 1, skipped: 0 }) });
    }
    return <button onClick={save}>Save</button>;
  }
  cleanup = mount(
    <Reader>
      <Receipts />
    </Reader>,
  );
  await page.getByRole("button", { name: "Save" }).click();
  expect(page.getByText("3 changes undone").query()).toBeInTheDocument();
  expect(page.getByText("Watch history restored", { exact: true }).query()).toBeNull();
  expect(page.getByText(/kept newer changes/).query()).toBeInTheDocument();
  expect(page.getByRole("button", { name: "Undo" }).query()).toBeInTheDocument();
});

it.each([
  ["A", "B"],
  ["B", "A"],
])(
  "counts recent Undos after marking the same series again · %s then %s",
  async (first, second) => {
    function Receipts() {
      const { begin, finish } = useWatchFeedback();
      function undo(target: string) {
        begin(target, "Restoring…", { kind: "other" });
        finish(target, { kind: "saved", ...undoNotice({ restored: 1, skipped: 0 }) });
      }
      return (
        <button
          onClick={() => {
            undo(first);
            undo(second);
            begin("A", "Saving…", { kind: "episode", episodeId: 5, watched: true });
            finish("A", {
              kind: "saved",
              message: "A marked watched",
              undo: () => {
                undo("A");
              },
            });
          }}
        >
          Save again
        </button>
      );
    }
    cleanup = mount(
      <Reader>
        <Receipts />
      </Reader>,
    );
    await page.getByRole("button", { name: "Save again" }).click();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    expect(page.getByText("3 changes undone").query()).toBeInTheDocument();
  },
);

it.each([
  [360, 800, "rotation"],
  [390, 844, "rotation"],
  [360, 800, "small resize"],
  [390, 844, "small resize"],
] as const)(
  "keeps the selected Undo caption in place at double text at %i × %i after %s",
  async (w, h, action) => {
    await page.viewport(w, h);
    const style = document.documentElement.style;
    const original = style.fontSize;
    style.fontSize = "200%";
    function Receipts() {
      const { finish } = useWatchFeedback();
      function save() {
        for (const title of [
          "The Last Overnight Train to the City Beyond the Endless Sea and Home Again",
          "Sugar Station",
          ...(action === "small resize"
            ? ["The Last Train to the City Beyond the Endless Sea"]
            : []),
        ])
          finish(title, {
            kind: "saved",
            message: title + " · Episode marked watched",
            markedWatched: true,
            undo: vi.fn(),
          });
      }
      return <button onClick={save}>Save</button>;
    }
    cleanup = mount(
      <Shell path="/show/7" date="2026-12-14">
        <WatchFeedback>
          <Receipts />
        </WatchFeedback>
      </Shell>,
    );
    try {
      await page.getByRole("button", { name: "Save" }).click();
      await document.fonts.ready;
      await userEvent.tab();
      await userEvent.tab();
      const button = page.getByRole("button", { name: "Undo" }).nth(1).element();
      const caption = page.getByRole("status").nth(1).element();
      const stack = button.closest(".undo-toast");
      if (!stack) throw Error("Missing receipt stack");
      const check = (clipped = false) => {
        expect(button).toHaveFocus();
        expect(button).toHaveAccessibleDescription("Sugar Station · Episode marked watched");
        const bounds = stack.getBoundingClientRect();
        for (const item of [button, caption]) {
          const box = item.getBoundingClientRect();
          expect(box.top).toBeGreaterThanOrEqual(bounds.top);
          if (clipped && item === caption) expect(box.bottom).toBeGreaterThan(bounds.bottom);
          else expect(box.bottom).toBeLessThanOrEqual(bounds.bottom);
        }
      };
      async function afterPaint() {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      }
      async function resize(width: number, height: number) {
        await page.viewport(width, height);
        await afterPaint();
      }
      if (action === "rotation") {
        check();
        await resize(h, w);
        check();
        await resize(w, h);
        check();
      } else {
        // Keep the middle Undo in sight while reading some of the previous receipt.
        for (const [distance, height] of [
          [22, h - 5],
          [90, h],
        ] as const) {
          caption.scrollIntoView({ block: "center", behavior: "instant" });
          await afterPaint();
          const place = stack.scrollTop - distance;
          const bounds = stack.getBoundingClientRect();
          const frame = window.frameElement?.getBoundingClientRect();
          await cdp().send("Input.dispatchMouseEvent", {
            type: "mouseWheel",
            x: (frame?.x ?? 0) + (bounds.left + 24) * (frame ? frame.width / innerWidth : 1),
            y:
              (frame?.y ?? 0) +
              (bounds.top + bounds.height / 2) * (frame ? frame.height / innerHeight : 1),
            deltaX: 0,
            deltaY: -distance,
          });
          await expect.poll(() => stack.scrollTop).toBe(place);
          check(distance === 90);
          await resize(w, height);
          expect(stack.scrollTop).toBe(place);
          check(distance === 90);
        }
      }
    } finally {
      style.fontSize = original;
    }
  },
);
