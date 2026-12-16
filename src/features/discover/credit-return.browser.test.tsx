import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import { EntryMemory } from "../../ui/entry-memory";
import { Shell } from "../../ui/shell";
import "../../ui/tokens.css";
import { fan } from "./credit-fixture";
import { DiscoverPage } from "./DiscoverPage";
import type { OnView } from "./measurement/observe";

const picks = Array.from({ length: 6 }, (_, i) => ({
  ...fan,
  id: 11 + i,
  tmdbId: 61 + i,
  title: "Autumn express " + String(i + 1),
  why: i === 1 || i === 3 ? fan.why : "Your library favours Adventure",
}));
const links = page.getByRole("link", { name: fan.why, exact: true });
const credit = links.nth(1);
const next = page.getByRole("button", { name: "Add Autumn express 4" });

async function openIssue(archived = false) {
  const archive = picks.slice(2);
  const reply = deferred<typeof archive>();
  const loadArchive = vi.fn(() => reply.promise).mockResolvedValueOnce(archive);
  await page.viewport(360, 800);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const view = vi.fn<OnView>();
  const add = vi.fn(),
    dismiss = vi.fn();
  const intercept = vi.fn((event: MouseEvent) => {
    expect(event.defaultPrevented).toBe(false);
    event.preventDefault();
  });
  document.addEventListener("click", intercept);
  onTestFinished(() => {
    document.removeEventListener("click", intercept);
    root.unmount();
    host.remove();
    expect(intercept).toHaveBeenCalledTimes(1);
    expect(add).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
  });
  function visit(entry: string, change = "") {
    const cards = picks.map((item) => {
      if (item.id !== 14) return item;
      if (change === "remapped") return { ...item, tmdbId: 144 };
      if (change === "replaced") return { ...item, id: 44 };
      if (change === "other source") return { ...item, source: { tmdbId: 115, title: "Amber" } };
      if (change === "ambiguous")
        return { ...item, source: { tmdbId: 112, title: "Amber", ambiguous: true as const } };
      return item;
    });
    const moved = change === "moved";
    flushSync(() => {
      root.render(
        <EntryMemory entry={entry}>
          {entry === "show" ? (
            <h2>Show</h2>
          ) : (
            <Shell path="/discover" date="2026-12-16">
              <DiscoverPage
                data={{
                  season: "Fall",
                  nextSeason: "Winter",
                  picks: moved ? [] : archived ? cards.slice(0, 2) : cards,
                  sequels: moved ? cards : [],
                  upcoming: [],
                }}
                eligibility={{
                  tracked: change === "removed" ? [115] : [112, 115],
                  dropped: change === "dropped" ? [112] : [],
                  dismissed: [],
                }}
                {...(archived ? { loadArchive } : {})}
                onView={view}
                add={add}
                dismiss={dismiss}
              />
            </Shell>
          )}
        </EntryMemory>,
      );
    });
  }
  visit("issue");
  await document.fonts.ready;
  await expect.poll(() => links.all()).toHaveLength(2);
  credit.element().scrollIntoView({ block: "center", behavior: "instant" });
  window.scrollBy({ top: -36, behavior: "instant" });
  page.getByRole("link", { name: "Autumn express 4", exact: true }).element().focus();
  await userEvent.tab();
  await expect.element(credit).toHaveFocus();
  const y = window.scrollY;
  const top = credit.element().getBoundingClientRect().top;
  expect(y).toBeGreaterThan(300);
  return {
    visit,
    y,
    top,
    view,
    publish: () => {
      reply.resolve(archive);
    },
  };
}

it.each(["keyboard", "pointer"])(
  "returns to this card’s shared reason after %s activation and Back",
  async (method) => {
    const { visit, y, top, view } = await openIssue();
    if (method === "keyboard") await userEvent.keyboard("{Enter}");
    else await credit.click();
    visit("show");
    expect(view).toHaveBeenCalledWith(expect.objectContaining({ id: 14, position: 4 }));
    view.mockClear();
    visit("issue");
    // The router can restore a slightly different offset before the first frame.
    window.scrollTo(0, y - 3);
    await new Promise(requestAnimationFrame);
    expect(credit.element()).toHaveFocus();
    expect(window.scrollY).toBe(y);
    expect(credit.element().getBoundingClientRect().top).toBe(top);
    await userEvent.tab();
    await expect.element(next).toHaveFocus();
    expect(window.scrollY).toBe(y);
    expect(view.mock.calls.filter(([event]) => event.kind === "action")).toHaveLength(0);
    visit("show");
    visit("issue");
    await new Promise(requestAnimationFrame);
    expect(document.body).toHaveFocus();
  },
);

it.each([
  "interrupted",
  "modified",
  "fresh",
  "replaced",
  "remapped",
  "removed",
  "other source",
  "ambiguous",
  "dropped",
  "moved",
  "wheel",
])("does not reclaim a %s return", async (change) => {
  const { visit, y } = await openIssue();
  if (change === "modified")
    credit
      .element()
      .dispatchEvent(new MouseEvent("click", { ctrlKey: true, bubbles: true, cancelable: true }));
  else await userEvent.keyboard("{Enter}");
  if (change === "interrupted") {
    window.dispatchEvent(new PopStateEvent("popstate"));
    await new Promise(requestAnimationFrame);
    expect(credit.element()).toHaveFocus();
    expect(window.scrollY).toBe(y);
  }
  visit("show");
  visit(change === "fresh" ? "new" : "issue", change);
  window.scrollTo(0, y - 24);
  if (change === "wheel") document.dispatchEvent(new WheelEvent("wheel"));
  await new Promise(requestAnimationFrame);
  expect(document.body).toHaveFocus();
  expect(window.scrollY).toBe(y - 24);
});

it.each(["none", "wheel", "scroll"])(
  "waits for the original archive card with interruption %s",
  async (interrupt) => {
    const { visit, top, publish } = await openIssue(true);
    await userEvent.keyboard("{Enter}");
    visit("show");
    visit("issue");
    // The router can move the document before the first frame.
    window.scrollTo(0, 32);
    await new Promise(requestAnimationFrame);
    expect(links.all()).toHaveLength(1);
    expect(window.scrollY).toBe(32);
    if (interrupt === "wheel") document.dispatchEvent(new WheelEvent("wheel"));
    if (interrupt === "scroll") {
      window.scrollTo(0, 116);
      await new Promise(requestAnimationFrame);
      expect(window.scrollY).toBe(116);
    }
    publish();
    await expect.poll(() => links.all()).toHaveLength(2);
    await new Promise(requestAnimationFrame);
    if (interrupt !== "none") {
      expect.soft(window.scrollY).toBe(interrupt === "scroll" ? 116 : 32);
      expect(document.body).toHaveFocus();
    } else {
      expect(credit.element()).toHaveFocus();
      expect(credit.element().getBoundingClientRect().top).toBe(top);
    }
  },
);
