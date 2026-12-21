import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished } from "vitest";
import { page, userEvent } from "vitest/browser";
import { EntryMemory } from "../../ui/entry-memory";
import { Shell } from "../../ui/shell";
import { series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

const shows = Array.from({ length: 30 }, (_, i) => {
  const show = series(i === 11 ? "Winter Radio" : "Volume " + String(i), {
    tmdbId: i + 1,
    status: i === 29 ? "completed" : "watching",
    lastActivityAt: "2026-11-" + String(30 - i).padStart(2, "0"),
  });
  return { show, facts: showFacts(show, "2026-12-14") };
});

// Intercept after the Library records the native activation.
function preventNavigation() {
  document.addEventListener(
    "click",
    (event) => {
      event.preventDefault();
    },
    { once: true },
  );
}

function shelf() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const size = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  onTestFinished(() => {
    root.unmount();
    host.remove();
    document.documentElement.style.fontSize = size;
    window.scrollTo(0, 0);
  });
  return (entry: string, gutter = 0) => {
    host.style.paddingInlineEnd = String(gutter) + "px";
    flushSync(() => {
      root.render(
        <Shell path={entry} date="2026-12-14">
          <EntryMemory entry={entry}>
            {entry === "/library" ? <Library shows={shows} /> : <h2>Show</h2>}
          </EntryMemory>
        </Shell>,
      );
    });
  };
}

it.each([
  [800, 360, "below"],
  [800, 360, "above"],
  [360, 800, "below"],
  [800, 360, "readable"],
  [800, 360, "pointer"],
] as const)("restores the poster at %i × %i (%s)", async (width, height, crop) => {
  await page.viewport(width, height);
  const visit = shelf();
  visit("/library");
  await document.fonts.ready;
  const book = page.getByRole("link", { name: /^Watching Winter Radio/ });
  const name = page.getByRole("heading", { name: "Winter Radio" });
  const dock = page.getByRole("complementary").element().getBoundingClientRect().top;
  const link = book.element();
  link.focus();
  link.scrollIntoView({ block: "center" });
  const toolbar = document.querySelector(".library-toolbar");
  if (!toolbar) throw Error("Missing toolbar");
  const top = toolbar.getBoundingClientRect().bottom;
  const title = name.element().getBoundingClientRect();
  if (crop === "above") window.scrollBy(0, title.bottom - top + 10);
  else if (crop === "readable") window.scrollBy(0, title.top - top - 1);
  else window.scrollBy(0, link.getBoundingClientRect().top - dock + 80);
  const before = scrollY;
  preventNavigation();
  if (crop === "pointer") await book.click({ position: { x: 36, y: 36 }, force: true });
  else await userEvent.keyboard("{Enter}");
  visit("/show/12");
  visit("/library");
  await expect.element(book, { timeout: 700 }).toHaveFocus();
  if (crop === "pointer" || crop === "readable") {
    expect(scrollY).toBe(before);
    return;
  }
  const restored = name.element().getBoundingClientRect();
  expect(restored.top).toBeGreaterThanOrEqual(top);
  expect(restored.bottom).toBeLessThanOrEqual(dock);
  expect(Math.min(restored.top - top, dock - restored.bottom)).toBeLessThan(10);
});

it.each([
  [360, 800],
  [800, 360],
] as const)(
  "keeps the focused poster title in place when Back adds a scrollbar at %i × %i",
  async (width, height) => {
    await page.viewport(width, height);
    const visit = shelf();
    visit("/library");
    const status = page.getByLabelText("Show status");
    await status.selectOptions("all");
    await document.fonts.ready;
    const book = page.getByRole("link", { name: /^Watching Winter Radio/ });
    const name = page.getByRole("heading", { name: "Winter Radio" });
    const titleTop = () => {
      const box = name.element().getBoundingClientRect();
      const center = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      expect(book.element().contains(center)).toBe(true);
      return box.top;
    };
    book.element().focus();
    name.element().scrollIntoView({ block: "center", behavior: "instant" });
    const before = titleTop();
    preventNavigation();
    await userEvent.keyboard("{Enter}");
    visit("/show/12");
    // Reserve a desktop scrollbar without changing the viewport or text size.
    visit("/library", 15);
    await expect.element(book, { timeout: 700 }).toHaveFocus();
    expect(status.element()).toHaveValue("all");
    expect(Math.abs(titleTop() - before)).toBeLessThan(1);
  },
);

it("keeps the keyboard title readable when rotation precedes the Back scroll event", async () => {
  await page.viewport(360, 800);
  const visit = shelf();
  const frame = window.frameElement?.closest("iframe");
  if (!frame) throw Error("Expected browser viewport");
  const style = frame.style.cssText;
  onTestFinished(() => {
    frame.style.cssText = style;
  });
  visit("/library");
  await document.fonts.ready;
  const book = page.getByRole("link", { name: /^Watching Winter Radio/ });
  const name = page.getByRole("heading", { name: "Winter Radio" });
  book.element().focus();
  name.element().scrollIntoView({ block: "center", behavior: "instant" });
  preventNavigation();
  await userEvent.keyboard("{Enter}");
  visit("/show/12");
  await new Promise(requestAnimationFrame);
  expect(scrollY).toBe(0);

  visit("/library");
  // Rotate in the same frame as the return, before scroll listeners run.
  await new Promise(requestAnimationFrame);
  expect(book.element()).toHaveFocus();
  expect(scrollY).toBeGreaterThan(1000);
  frame.style.width = "800px";
  frame.style.height = "360px";
  expect([innerWidth, innerHeight]).toEqual([800, 360]);
  await new Promise(requestAnimationFrame);
  expect(book.element()).toHaveFocus();
  const heading = name.element();
  const box = heading.getBoundingClientRect();
  for (const y of [box.top + 1, box.bottom - 1])
    expect(heading.contains(document.elementFromPoint(box.x + box.width / 2, y))).toBe(true);
});
