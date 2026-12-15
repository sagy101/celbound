import { useState } from "react";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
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
      await userEvent.keyboard("{Enter}");
      expect(tick).toBeDisabled();
      if (action === "scroll") window.scrollBy({ top: innerHeight, behavior: "instant" });
      if (action === "refocus") previous.focus();
      const place = window.scrollY;
      release();
      const undo = page.getByRole("button", { name: "Undo", exact: true }).nth(1);
      await expect.element(undo, { timeout: 500 }).toBeEnabled();
      if (action !== "save") {
        expect(window.scrollY).toBe(place);
        if (action === "refocus") expect(previous).toHaveFocus();
        else expect(tick).not.toHaveFocus();
        return;
      }
      clear();
      undo.element().focus();
      await userEvent.keyboard("{Enter}");
      await expect
        .element(page.getByText(/Watch history restored/), { timeout: 500 })
        .toBeVisible();
      clear();
    } finally {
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
