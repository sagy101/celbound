import { useState } from "react";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { deferred } from "../../../tests/deferred";
import { Shell } from "../../../ui/shell";
import { episode, mount, series } from "./catalog-fixture";
import { ShowPage } from "./ShowPage";
import { WatchFeedback, useWatchFeedback } from "./watch-feedback";
import "../../../ui/tokens.css";

function EarlierSave() {
  const { begin, finish } = useWatchFeedback();
  function save() {
    begin(
      "/show/8",
      "Saving…",
      { kind: "other" },
      "The Last Overnight Train to the City Beyond the Endless Sea and Home Again",
    );
    finish("/show/8", {
      kind: "saved",
      message: "Episode marked watched",
      markedWatched: true,
      undo: () => undefined,
    });
  }
  return <button onClick={save}>Watch another series</button>;
}

const show = series("Sugar Station", {
  episodes: Array.from({ length: 40 }, (_, i) =>
    episode(i + 1, { name: "Lantern " + String(i + 1), runtime: null }),
  ),
});

it.each([
  ["save", "100%"],
  ["save", "200%"],
  ["rotate", "100%"],
  ["rotate", "200%"],
  ["rotate-save", "200%"],
  ["rotate-save", "100%"],
  ["rotate-scroll", "200%"],
  ["rotate-scroll-resize", "100%"],
  ["rotate-scroll-resize", "200%"],
  ["rotate-refocus", "200%"],
  ["rotate-interrupt", "200%"],
  ["scroll", "200%"],
  ["refocus", "200%"],
] as const)(
  "keeps the reader’s place through a delayed guide %s at %s text",
  async (action, scale) => {
    await page.viewport(360, 800);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = scale;
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const cleanup = mount(
      <Shell path="/show/7" date="2026-12-14">
        <WatchFeedback>
          <EarlierSave />
          <ShowPage
            show={show}
            onChange={async (change) => {
              if (change.kind === "restore") return { undo: { restored: 1, skipped: 0 } };
              await hold;
              return { undoToken: "receipt" };
            }}
          />
        </WatchFeedback>
      </Shell>,
    );
    const resize = new AbortController();
    try {
      await document.fonts.ready;
      await page.getByRole("button", { name: "Watch another series" }).click();
      const previous = page.getByRole("button", { name: "Undo", exact: true }).element();
      const stack = previous.closest(".undo-toast");
      if (!stack) throw Error("Expected first receipt");
      const tick = page.getByRole("button", { name: "Mark S01E22 watched", exact: true }).element();
      tick.focus();
      window.scrollBy({
        top:
          Math.ceil(tick.getBoundingClientRect().bottom - stack.getBoundingClientRect().top) + 10,
        behavior: "instant",
      });
      const clear = () => {
        expect(tick).toHaveFocus();
        expect(tick.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
        expect(tick.getBoundingClientRect().bottom).toBeLessThan(stack.getBoundingClientRect().top);
      };
      clear();
      // Model browser scroll anchoring during an orientation change.
      if (action.startsWith("rotate-"))
        window.addEventListener(
          "resize",
          () => {
            window.scrollBy({ top: -200, behavior: "instant" });
          },
          {
            once: true,
            signal: resize.signal,
          },
        );
      await userEvent.keyboard("{Enter}");
      expect(tick).toBeDisabled();
      if (action.startsWith("rotate-")) {
        await page.viewport(800, 360);
        await new Promise(requestAnimationFrame);
      }
      if (action === "rotate-scroll-resize") {
        const before = window.scrollY;
        window.scrollBy({ top: 3 * innerHeight, behavior: "instant" });
        await new Promise(requestAnimationFrame);
        expect(window.scrollY).toBeGreaterThan(before);
        await page.viewport(800, 390);
        await new Promise(requestAnimationFrame);
      }
      if (action === "rotate-interrupt") {
        previous.focus();
        previous.blur();
      }
      if (action === "scroll" || action === "rotate-scroll")
        window.scrollBy({ top: innerHeight, behavior: "instant" });
      if (action === "refocus" || action === "rotate-refocus") previous.focus();
      const place = window.scrollY;
      release();
      const undo = page.getByRole("button", { name: "Undo", exact: true }).nth(1);
      await expect.element(undo, { timeout: 500 }).toBeEnabled();
      if (action !== "save" && action !== "rotate-save" && action !== "rotate") {
        expect(window.scrollY).toBe(place);
        if (action === "refocus" || action === "rotate-refocus") expect(previous).toHaveFocus();
        else expect(tick).not.toHaveFocus();
        return;
      }
      clear();
      if (action === "rotate-save") {
        const rect = tick.getBoundingClientRect();
        expect(rect.top).toBeGreaterThanOrEqual(6);
        expect(rect.bottom + 6).toBeLessThanOrEqual(stack.getBoundingClientRect().top);
        return;
      }
      undo.element().focus();
      if (action === "rotate") await page.viewport(800, 360);
      await userEvent.keyboard("{Enter}");
      await expect
        .element(page.getByText(/Watch history restored/), { timeout: 500 })
        .toBeVisible();
      clear();
    } finally {
      resize.abort();
      cleanup();
      document.documentElement.style.fontSize = original;
    }
  },
);

it("retains guide focus when advancing the cover changes the scroll offset", async () => {
  await page.viewport(360, 800);
  const title =
    "The Longest Night Train Out Of Tokyo, or How the Bamboo Forest Was Rescued By All the Neighbouring Villages in Summer";
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  function Guide() {
    const [saved, setSaved] = useState(false);
    const current = series("Sugar Station", {
      episodes: show.episodes.map((entry, i) => ({
        ...entry,
        name: i === 21 ? title : entry.name,
        watched: i < 21 || (i === 21 && saved),
      })),
    });
    return (
      <ShowPage
        show={current}
        onChange={async () => {
          await hold;
          setSaved(true);
          return { undoToken: "saved" };
        }}
      />
    );
  }
  const cleanup = mount(
    <Shell path="/show/7" date="2026-12-14">
      <WatchFeedback>
        <Guide />
      </WatchFeedback>
    </Shell>,
  );
  try {
    await document.fonts.ready;
    const tick = page.getByRole("button", { name: "Mark S01E22 watched", exact: true }).element();
    tick.focus();
    tick.scrollIntoView({ block: "center", behavior: "instant" });
    const top = tick.getBoundingClientRect().top;
    await userEvent.keyboard("{Enter}");
    release();
    await expect.element(page.getByRole("button", { name: "Undo" })).toBeVisible();
    expect(Math.abs(tick.getBoundingClientRect().top - top)).toBeLessThanOrEqual(2);
    expect(tick).toHaveFocus();
  } finally {
    cleanup();
  }
});

it.each([320, 360])(
  "holds the last Show controls through a pending pointer Undo at %i",
  async (width) => {
    await page.viewport(width, width === 320 ? 568 : 800);
    const style = document.documentElement.style;
    const original = style.fontSize;
    style.fontSize = "200%";
    const held = deferred<{ restored: number; skipped: number }>();
    const cleanup = mount(
      <Shell path="/show/7" date="2026-12-14">
        <WatchFeedback>
          <ShowPage
            show={show}
            onChange={async (action) => {
              if (action.kind !== "restore") return { undoToken: "range" };
              return { undo: await held.promise };
            }}
          />
        </WatchFeedback>
      </Shell>,
    );
    try {
      await document.fonts.ready;
      await page.getByRole("button", { name: "Mark through… · Season 1" }).click();
      await userEvent.keyboard("{End}{Tab}{Tab}{Enter}");
      const undo = page.getByRole("button", { name: "Undo", exact: true });
      await expect.element(undo).toBeEnabled();
      const stack = undo.element().closest<HTMLElement>(".undo-toast");
      const settings = document.querySelector(".show-settings");
      if (!stack || !settings) throw Error("Missing Show controls");
      const padding = () => parseFloat(getComputedStyle(settings).paddingBottom);
      await expect.poll(padding).toBe(stack.offsetHeight);
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      const top = settings.getBoundingClientRect().top;
      await undo.click();
      await expect.element(page.getByText("Undoing watch change…")).toBeVisible();
      await expect.poll(padding).toBe(stack.offsetHeight);
      expect.soft(Math.abs(settings.getBoundingClientRect().top - top)).toBeLessThanOrEqual(2);
      held.resolve({ restored: 3, skipped: 0 });
      await expect.element(page.getByText("Watch history restored")).toBeVisible();
      await expect.poll(padding).toBe(stack.offsetHeight);
      expect(Math.abs(settings.getBoundingClientRect().top - top)).toBeLessThanOrEqual(2);
      await page.getByRole("button", { name: "Dismiss" }).click();
      await expect.poll(padding).toBe(0);
    } finally {
      cleanup();
      style.fontSize = original;
    }
  },
);

it.each([
  ["keyboard", []],
  ["scroll", []],
  ["refocus", []],
  ["pointer", []],
  ["readded", []],
  ["scroll", ["pointer"]],
  ["pointer", ["keyboard"]],
  ["keyboard", ["keyboard"]],
  ["keyboard", ["pointer", "keyboard"]],
] as const)(
  "returns from a distant range Undo at double text only while requested, %s with retries %j",
  async (mode, retries) => {
    await page.viewport(360, 800);
    const style = document.documentElement.style;
    const original = style.fontSize;
    style.fontSize = "200%";
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let attempts = 0;
    function Guide() {
      const [watched, setWatched] = useState(false);
      const [addedAt, setAddedAt] = useState("2026-12-12");
      const episodes = [1, 2, 3].map((id) =>
        episode(id, { watched, name: "A letter from the last railway station" }),
      );
      return (
        <ShowPage
          show={series("Night Train", { episodes, addedAt })}
          onChange={async (action) => {
            if (action.kind === "restore") {
              await hold;
              if (attempts++ < retries.length) throw new Error("Could not restore.");
              if (mode === "readded") setAddedAt("2026-12-16");
              setWatched(false);
              return { undo: { restored: 3, skipped: 0 } };
            }
            setWatched(true);
            return { undoToken: "range" };
          }}
        />
      );
    }
    const cleanup = mount(
      <Shell path="/show/7" date="2026-12-14">
        <WatchFeedback>
          <Guide />
        </WatchFeedback>
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const trigger = page.getByRole("button", { name: "Mark through… · Season 1" });
      trigger.element().focus();
      await userEvent.keyboard("{Enter}{End}{Tab}{Tab}");
      await expect.element(page.getByRole("button", { name: "Mark through S01E03" })).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      const undo = page.getByRole("button", { name: "Undo", exact: true });
      await expect.element(undo).toBeEnabled();
      await expect.element(trigger).toHaveFocus();
      for (let i = 0; i < 12 && document.activeElement !== undo.element(); i++)
        await userEvent.tab();
      await expect.element(undo).toHaveFocus();
      const button = trigger.element();
      expect(button.getBoundingClientRect().bottom).toBeLessThan(0);
      if (mode === "pointer") await undo.click();
      else await userEvent.keyboard("{Enter}");
      await expect.element(button).toBeDisabled();
      if (mode === "scroll") {
        document.dispatchEvent(new WheelEvent("wheel", { deltaY: -200 }));
        window.scrollBy({ top: -200, behavior: "instant" });
      }
      if (mode === "refocus") {
        const season = page.getByRole("button", { name: /^Season 1 / }).element();
        season.focus({ preventScroll: true });
        season.blur();
      }
      const before = button.getBoundingClientRect().top;
      release();
      for (const input of retries) {
        const retry = page.getByRole("button", { name: "Retry undo" });
        await expect.element(retry, { timeout: 800 }).toHaveFocus();
        if (input === "pointer") await retry.click();
        else await userEvent.keyboard("{Enter}");
      }
      await expect.element(page.getByText(/Watch history restored/)).toBeVisible();
      if ((retries.at(-1) ?? mode) === "keyboard") {
        await expect.element(button, { timeout: 700 }).toHaveFocus();
        const box = button.getBoundingClientRect();
        for (const y of [box.top + 1, box.bottom - 1]) {
          expect(button.contains(document.elementFromPoint(box.left + box.width / 2, y))).toBe(
            true,
          );
        }
      } else {
        expect(button).not.toHaveFocus();
        expect(button.getBoundingClientRect().bottom).toBeLessThan(0);
        // The cover can resize while the browser anchors the guide.
        if (retries.length)
          expect(Math.abs(button.getBoundingClientRect().top - before)).toBeLessThanOrEqual(2);
      }
    } finally {
      cleanup();
      style.fontSize = original;
    }
  },
);

it("keeps an offscreen episode unfocused after pointer Undo and keyboard Retry undo", async () => {
  await page.viewport(360, 800);
  const style = document.documentElement.style;
  const original = style.fontSize;
  style.fontSize = "200%";
  const longError =
    "Could not restore the watched episodes for this season. Please check your connection and try again.";
  const failures = ["Could not restore.", longError];
  let restores = 0;
  const cleanup = mount(
    <Shell path="/show/7" date="2026-12-14">
      <WatchFeedback>
        <ShowPage
          show={show}
          onChange={(action) => {
            if (action.kind !== "restore") return Promise.resolve({ undoToken: "episode" });
            const failure = failures[restores++];
            if (failure) return Promise.reject(new Error(failure));
            return Promise.resolve({ undo: { restored: 1, skipped: 0 } });
          }}
        />
      </WatchFeedback>
    </Shell>,
  );
  try {
    await document.fonts.ready;
    const tick = page.getByRole("button", { name: "Mark S01E22 watched", exact: true }).element();
    tick.focus();
    await userEvent.keyboard("{Enter}");
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await expect.element(undo).toBeEnabled();
    window.scrollBy({ top: 1500, behavior: "instant" });
    expect(tick.getBoundingClientRect().bottom).toBeLessThan(0);
    const place = window.scrollY;
    await undo.click();
    const retry = page.getByRole("button", { name: "Retry undo" });
    const alert = page.getByRole("alert");
    for (const failure of failures) {
      await expect.element(alert).toHaveTextContent(failure);
      await expect.element(retry).toHaveFocus();
      const message = alert.element().getBoundingClientRect();
      const stack = alert.element().closest(".undo-toast");
      if (!stack) throw Error("Missing watch receipt");
      expect(stack.scrollWidth).toBe(stack.clientWidth);
      const bounds = stack.getBoundingClientRect();
      expect(message.width).toBeGreaterThan(bounds.width / 2);
      if (failure === longError) {
        const text = alert.element();
        expect(text.scrollHeight).toBeGreaterThan(text.clientHeight);
        await userEvent.tab({ shift: true });
        expect(text).toHaveFocus();
        const focus = getComputedStyle(text);
        expect(parseFloat(focus.outlineWidth)).toBeGreaterThanOrEqual(2);
        expect(focus.outlineColor).toBe(focus.color);
        await userEvent.tab();
        expect(retry.element()).toHaveFocus();
      }
      for (const control of [retry, page.getByRole("button", { name: "Dismiss" })]) {
        const box = control.element().getBoundingClientRect();
        expect(box.left).toBeGreaterThanOrEqual(bounds.left);
        expect(box.right).toBeLessThanOrEqual(bounds.right);
        expect(box.top).toBeGreaterThanOrEqual(message.bottom);
        expect(box.bottom).toBeLessThanOrEqual(bounds.bottom);
      }
      await userEvent.keyboard("{Enter}");
    }
    await expect.element(page.getByText(/Watch history restored/)).toBeVisible();
    expect(tick).not.toHaveFocus();
    expect(window.scrollY).toBe(place);
  } finally {
    cleanup();
    style.fontSize = original;
  }
});

it.each(["uninterrupted", "refocus", "focus then blur"])(
  "handles a delayed single-episode Undo after %s",
  async (action) => {
    await page.viewport(360, 800);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "200%";
    const held = deferred<{ restored: number; skipped: number }>();
    const cleanup = mount(
      <Shell path="/show/7" date="2026-12-14">
        <WatchFeedback>
          <ShowPage
            show={show}
            onChange={async (change) =>
              change.kind === "restore" ? { undo: await held.promise } : { undoToken: "episode" }
            }
          />
        </WatchFeedback>
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const tick = page.getByRole("button", { name: "Mark S01E22 watched", exact: true }).element();
      tick.focus();
      await userEvent.keyboard("{Enter}");
      const undo = page.getByRole("button", { name: "Undo", exact: true });
      await expect.element(undo).toBeEnabled();
      window.scrollBy({ top: 1500, behavior: "instant" });
      expect(tick.getBoundingClientRect().bottom).toBeLessThan(0);
      // Match the receipt shortcut without moving the document.
      undo.element().focus({ preventScroll: true });
      await userEvent.keyboard("{Enter}");
      await expect.element(page.getByText("Undoing watch change…")).toBeVisible();
      expect(tick).toBeDisabled();
      const season = page.getByRole("button", { name: /^Season 1 / }).element();
      if (action !== "uninterrupted") {
        season.focus({ preventScroll: true });
        expect(season).toHaveFocus();
        if (action === "focus then blur") season.blur();
      }
      const place = window.scrollY;
      held.resolve({ restored: 1, skipped: 0 });
      await expect.element(page.getByText(/Watch history restored/)).toBeVisible();
      expect(tick).toBeEnabled();
      if (action === "uninterrupted") {
        expect(tick).toHaveFocus();
        const box = tick.getBoundingClientRect();
        expect(box.top).toBeGreaterThanOrEqual(0);
        expect(
          tick.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 1)),
        ).toBe(true);
      } else {
        expect.soft(window.scrollY).toBe(place);
        expect.soft(tick).not.toHaveFocus();
        if (action === "refocus") expect(season).toHaveFocus();
      }
    } finally {
      held.resolve({ restored: 1, skipped: 0 });
      cleanup();
      document.documentElement.style.fontSize = original;
    }
  },
);
