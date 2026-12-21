import { useState } from "react";
import { expect, it, onTestFinished } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount, series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

const date = "2026-12-15";
const frame = () => new Promise(requestAnimationFrame);

// Complete Undo after the shorter pending receipt clamps the viewport, but
// before the browser delivers the resulting scroll event.
async function receiptShrink() {
  const stack = document.querySelector(".undo-toast");
  if (!stack) throw Error("Expected Undo receipt");
  const before = window.scrollY;
  await new Promise<void>((resolve) => {
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      resolve();
    });
    observer.observe(stack);
  });
  expect(window.scrollY).toBeLessThan(before);
}

function Shelf({ waitForShrink = false }: { waitForShrink?: boolean }) {
  const [finished, setFinished] = useState(false);
  const shows = Array.from({ length: 20 }, (_, i) => {
    const moved = finished && i === 19;
    const show = series("Winter Express " + String(i).padStart(3, "0"), {
      tmdbId: i + 1,
      lastActivityAt: moved ? date : "2026-12-01",
    });
    return {
      show,
      facts: showFacts(show, date),
      spine: {
        watch: moved
          ? null
          : { id: i + 1, season: 1, episode: 2, version: { addedAt: date, changedAt: null } },
        unwatch: { id: i + 51, season: 1, episode: 1 },
      },
    };
  });
  return (
    <Shell path="/library" date={date}>
      <Library
        shows={shows}
        actions={{
          save: async () => {
            await frame();
            await frame();
            setFinished(true);
            return { undoToken: "proof", milestone: null };
          },
          restore: async () => {
            if (waitForShrink) await receiptShrink();
            setFinished(false);
            return { restored: 1, skipped: 0 };
          },
        }}
      />
    </Shell>
  );
}

it("preserves the last keyboard slot as the previous confirmation shrinks", async () => {
  await page.viewport(360, 800);
  const cleanup = mount(<Shelf />);
  onTestFinished(() => {
    cleanup();
    window.scrollTo(0, 0);
  });
  await page.getByRole("button", { name: "Spines" }).click();
  await document.fonts.ready;
  for (let i = 0; i < 2; i++) {
    const button = page.getByRole("button", { name: /Watch S01E02 · Winter Express 019/ });
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    button.element().focus({ preventScroll: true });
    await userEvent.keyboard("{Enter}");
    const undo = page.getByRole("button", { name: "Undo" });
    await expect.element(undo).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: /Winter Express 018/ }), { timeout: 550 })
      .toHaveFocus();
    undo.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Watch history restored")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: /Winter Express 019/ }), { timeout: 550 })
      .toHaveFocus();
    await frame();
    await frame();
  }
});

it("returns from Undo after Tab reveals both commands on the replacement spine", () =>
  restoreLastSpine(false));

it("returns from Undo when the shelf regrows before the scroll event", () =>
  restoreLastSpine(true));

async function restoreLastSpine(waitForShrink: boolean) {
  await page.viewport(800, 360);
  const root = document.documentElement;
  const previous = root.style.fontSize;
  root.style.fontSize = "200%";
  const cleanup = mount(<Shelf waitForShrink={waitForShrink} />);
  onTestFinished(() => {
    cleanup();
    root.style.fontSize = previous;
    window.scrollTo(0, 0);
  });
  await page.getByRole("button", { name: "Spines" }).click();
  await document.fonts.ready;
  const title = page.getByRole("link", { name: /Winter Express 019/ });
  window.scrollTo({ top: root.scrollHeight, behavior: "instant" });
  title.element().focus({ preventScroll: true });
  await userEvent.keyboard("{Tab}{Enter}");
  await expect.element(page.getByRole("link", { name: /Winter Express 018/ })).toHaveFocus();
  await userEvent.keyboard("{Tab}{Tab}");
  await expect
    .element(page.getByRole("button", { name: /Unwatch S01E01 · Winter Express 018/ }), {
      timeout: 550,
    })
    .toHaveFocus();
  page.getByRole("button", { name: "Undo" }).element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Watch history restored")).toBeVisible();
  await expect.element(title, { timeout: 550 }).toHaveFocus();
}
