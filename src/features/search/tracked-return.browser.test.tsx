import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished } from "vitest";
import { page, userEvent } from "vitest/browser";
import { EntryMemory } from "../../ui/entry-memory";
import { Shell } from "../../ui/shell";
import "../../ui/tokens.css";
import { SearchPage } from "./SearchPage";

const shows = Array.from({ length: 24 }, (_, i) => ({
  name: "Station " + String(i + 1),
  originalName: "Station",
  tmdbId: i + 1,
  firstAirDate: null,
  posterPath: null,
}));
const field = page.getByRole("searchbox");
const result = page.getByRole("link", { name: /Station 14 In library/ });
const next = page.getByRole("link", { name: /Station 15 In library/ });

async function openResults() {
  await page.viewport(360, 800);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  // The app's document listener handles route changes after the link handler.
  const intercept = (event: MouseEvent) => {
    expect(event.defaultPrevented).toBe(false);
    event.preventDefault();
  };
  document.addEventListener("click", intercept);
  onTestFinished(() => {
    document.removeEventListener("click", intercept);
    root.unmount();
    host.remove();
  });
  function visit(entry: string) {
    flushSync(() => {
      root.render(
        <EntryMemory entry={entry}>
          {entry === "away" ? (
            <h2>Other page</h2>
          ) : (
            <Shell path="/search" date="2026-12-16">
              <SearchPage
                shows={shows}
                catalogConfigured={false}
                search={() => Promise.resolve([])}
                preview={() => Promise.resolve([])}
                add={() => Promise.resolve()}
              />
            </Shell>
          )}
        </EntryMemory>,
      );
    });
  }
  visit("results");
  await expect.element(field).toHaveFocus();
  await field.fill("Station");
  await document.fonts.ready;
  const link = result.element();
  link.scrollIntoView({ block: "center", behavior: "instant" });
  window.scrollBy({ top: -36, behavior: "instant" });
  link.focus({ preventScroll: true });
  const at = window.scrollY;
  expect(at).toBeGreaterThan(500);
  return { visit, at, link };
}

it.each(["keyboard", "pointer"])(
  "continues at the tracked link after %s activation, Show and Back",
  async (kind) => {
    const { visit, at } = await openResults();
    if (kind === "keyboard") await userEvent.keyboard("{Enter}");
    else await result.click();
    visit("away");
    visit("results");
    // Simulate router scroll restoration and a layout shift before the first frame.
    window.scrollTo(0, kind === "keyboard" ? at : at - 40);
    await new Promise(requestAnimationFrame);
    await expect.element(field).toHaveValue("Station");
    expect(window.scrollY).toBe(at);
    expect(document.activeElement).toBe(result.element());
    await userEvent.tab();
    await expect.element(next).toHaveFocus();
    expect(window.scrollY).toBe(at);
    visit("away");
    visit("results");
    await new Promise(requestAnimationFrame);
    await expect.element(field).toHaveFocus();
  },
);

it.each(["interrupted", "modified", "fresh", "resumed"])(
  "leaves %s Search visits independent",
  async (kind) => {
    const { visit, at, link } = await openResults();
    if (kind === "modified") {
      link.dispatchEvent(
        new MouseEvent("click", { ctrlKey: true, bubbles: true, cancelable: true }),
      );
    } else {
      await userEvent.keyboard("{Enter}");
      if (kind === "interrupted") {
        window.dispatchEvent(new PopStateEvent("popstate"));
        await new Promise(requestAnimationFrame);
        expect(document.activeElement).toBe(link);
        expect(window.scrollY).toBe(at);
      } else if (kind === "resumed") {
        await userEvent.tab();
        await expect.element(next).toHaveFocus();
        expect(window.scrollY).toBe(at);
      }
    }
    visit("away");
    visit(kind === "fresh" ? "new" : "results");
    await new Promise(requestAnimationFrame);
    await expect.element(field).toHaveFocus();
    await expect.element(field).toHaveValue(kind === "fresh" ? "" : "Station");
  },
);
