import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { DiscoverPage } from "./DiscoverPage";
import { fan } from "./credit-fixture";
import "../../ui/tokens.css";
import { Shell } from "../../ui/shell";

let cleanup: () => void;
afterEach(() => {
  cleanup();
});

async function warmIssue(lead = fan) {
  const sibling = {
    ...fan,
    id: 12,
    tmdbId: 312,
    title: "Moonlit Pier",
    why: "Recommended by fans of Moss",
    source: { tmdbId: 113, title: "Moss" },
  };
  const earlier = { ...lead, id: 13, tmdbId: 313, title: "Night train" };
  const later = { ...sibling, id: 14, tmdbId: 314, title: "Last stop" };
  const data = {
    season: "Fall",
    nextSeason: "Winter",
    picks: [lead, sibling],
    sequels: [],
    upcoming: [],
  };
  const loadArchive = vi.fn().mockResolvedValue([earlier, later]);
  const add = vi.fn();
  const dismiss = vi.fn();
  const url = location.href;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    root.unmount();
    host.remove();
    history.replaceState(history.state, "", url);
  };
  function draw(tracked: number[], dropped: number[] = []) {
    flushSync(() => {
      root.render(
        <Shell path="/discover" date="2026-12-15">
          <DiscoverPage
            data={data}
            loadArchive={loadArchive}
            eligibility={{ tracked, dropped, dismissed: [] }}
            add={add}
            dismiss={dismiss}
          />
        </Shell>,
      );
    });
  }
  draw([112, 113]);
  const sources = page.getByRole("link", { name: lead.why });
  await expect.poll(() => sources.all()).toHaveLength(2);
  return { add, dismiss, draw, sources, earlier, sibling, later, loadArchive };
}

it.each(["removed", "dropped"])(
  "retires a %s source in the open issue without losing the reader's place",
  async (change) => {
    const { draw, sources, earlier, sibling, later, loadArchive } = await warmIssue();
    const story = change === "removed" ? fan : earlier;
    const next = change === "removed" ? sibling : later;
    const title = page.getByRole("link", { name: story.title, exact: true });
    await title.click();
    const dialog = page.getByRole("dialog", { name: story.title });
    await expect.element(dialog.getByText(fan.why)).toBeVisible();
    if (change === "removed") draw([113]);
    else draw([112, 113], [112]);
    expect(dialog.getByText("Recommended by fans", { exact: true }).all()).toHaveLength(1);
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(page.getByRole("dialog", { name: next.title })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(title).toHaveFocus();
    expect(sources.all()).toHaveLength(0);
    expect(page.getByText("Recommended by fans", { exact: true }).all()).toHaveLength(2);
    expect(page.getByRole("link", { name: sibling.why }).all()).toHaveLength(2);
    draw([112, 113]);
    expect(sources.all()).toHaveLength(2);
    expect(loadArchive).toHaveBeenCalledTimes(1);
  },
);

it.each([
  ["seasonal", "no-preference"],
  ["archive", "no-preference"],
  ["seasonal", "reduce"],
  ["archive", "reduce"],
] as const)(
  "returns a retiring %s credit to its own title without activation, motion %s",
  async (section, motion) => {
    await page.viewport(360, 800);
    const { add, dismiss, draw, sources, earlier } = await warmIssue();
    await cdp().send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: motion }],
    });
    try {
      const archived = section === "archive";
      const card = archived ? earlier : fan;
      const title = page.getByRole("link", { name: card.title, exact: true });
      const url = location.href;
      title.element().focus();
      await userEvent.keyboard("{Tab}");
      await expect.element(sources.nth(archived ? 1 : 0)).toHaveFocus();
      if (archived) draw([112, 113], [112]);
      else draw([113]);
      expect(sources.all()).toHaveLength(0);
      await expect.element(title, { timeout: 500 }).toHaveFocus();
      const held = new KeyboardEvent("keydown", {
        key: "Enter",
        repeat: true,
        bubbles: true,
        cancelable: true,
      });
      title.element().dispatchEvent(held);
      expect(held.defaultPrevented).toBe(true);
      await userEvent.keyboard("{Tab}");
      await expect.element(page.getByRole("button", { name: "Add " + card.title })).toHaveFocus();
      expect(location.href).toBe(url);
      expect(page.getByRole("dialog").all()).toHaveLength(0);
      expect(add).not.toHaveBeenCalled();
      expect(dismiss).not.toHaveBeenCalled();
    } finally {
      await cdp().send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);

it.each(["above", "visible", "moved on"])(
  "keeps the reader’s position when the credit retires at double type (%s)",
  async (position) => {
    await page.viewport(360, 800);
    const root = document.documentElement;
    const previous = root.style.fontSize;
    root.style.fontSize = "200%";
    try {
      const name = "The Lighthouse Beyond the Sea of Thousands of Stars (2018)";
      const { draw, sources } = await warmIssue({
        ...fan,
        why: "Recommended by fans of " + name,
        source: { tmdbId: 112, title: name },
      });
      await document.fonts.ready;
      const title = page.getByRole("link", { name: fan.title, exact: true }).element();
      const credit = sources.first().element();
      credit.focus({ preventScroll: true });
      const target =
        position === "moved on"
          ? credit.getBoundingClientRect().bottom + 60
          : position === "above"
            ? credit.getBoundingClientRect().top
            : title.getBoundingClientRect().top - 60;
      window.scrollBy({ top: target, behavior: "instant" });
      await new Promise(requestAnimationFrame);
      const before = title.getBoundingClientRect().top;
      if (position === "visible") expect(before).toBeGreaterThan(0);
      else expect(before).toBeLessThan(0);
      // Scroll anchoring may adjust scrollY when the ticket above shrinks.
      // Measure what the reader sees, including when they moved past the card.
      const anchor =
        position === "moved on"
          ? page.getByRole("button", { name: "Add " + fan.title }).element()
          : title;
      const offset = anchor.getBoundingClientRect().top;
      if (position !== "above") expect(offset).toBeGreaterThan(0);
      expect(offset).toBeLessThan(innerHeight);
      draw([113]);
      await new Promise(requestAnimationFrame);
      if (position === "moved on") {
        expect(document.body).toHaveFocus();
        await userEvent.keyboard("{Enter}");
        expect(page.getByRole("dialog").all()).toHaveLength(0);
      } else expect(title).toHaveFocus();
      if (position !== "above")
        expect(Math.abs(anchor.getBoundingClientRect().top - offset)).toBeLessThan(1);
      if (position === "moved on") return;
      const { top, bottom, left, width } = title.getBoundingClientRect();
      const style = getComputedStyle(title);
      expect(top).toBeGreaterThanOrEqual(
        parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset),
      );
      expect(bottom).toBeLessThan(
        page.getByRole("navigation", { name: "Primary" }).element().getBoundingClientRect().top,
      );
      for (const y of [top + 1, bottom - 1])
        expect(title.contains(document.elementFromPoint(left + width / 2, y))).toBe(true);
    } finally {
      root.style.fontSize = previous;
    }
  },
);

it("keeps the credit’s opening word intact on a compact card at double type", async () => {
  await page.viewport(360, 800);
  const root = document.documentElement;
  const previous = root.style.fontSize;
  root.style.fontSize = "200%";
  try {
    const { sibling } = await warmIssue();
    await document.fonts.ready;
    const credit = page.getByRole("link", { name: sibling.why }).first().element();
    const text = document.createTreeWalker(credit, NodeFilter.SHOW_TEXT).nextNode();
    if (!text) throw new Error("Missing credit");
    const word = document.createRange();
    word.setStart(text, 0);
    word.setEnd(text, "Recommended".length);
    expect(word.toString()).toBe("Recommended");
    expect(word.getClientRects()).toHaveLength(1);
    expect(credit.scrollWidth).toBeLessThanOrEqual(credit.clientWidth);
  } finally {
    root.style.fontSize = previous;
  }
});

it("respects a different target focused in the same refresh", async () => {
  const { draw, sources, sibling } = await warmIssue();
  const other = page.getByRole("link", { name: sibling.title, exact: true }).element();
  sources.first().element().focus();
  draw([113]);
  other.focus();
  await new Promise(requestAnimationFrame);
  expect(other).toHaveFocus();
});

it("leaves keyboard focus alone after the reader tabs to an unrelated credit", async () => {
  const { draw, sources, sibling } = await warmIssue();
  page.getByRole("link", { name: fan.title, exact: true }).element().focus();
  await userEvent.keyboard("{Tab}");
  await expect.element(sources.first()).toHaveFocus();
  await userEvent.keyboard("{Tab}{Tab}{Tab}{Tab}");
  const unaffected = page.getByRole("link", { name: sibling.why }).first();
  await expect.element(unaffected).toHaveFocus();
  draw([113]);
  expect(sources.all()).toHaveLength(0);
  await new Promise(requestAnimationFrame);
  expect(unaffected.element()).toHaveFocus();
});
