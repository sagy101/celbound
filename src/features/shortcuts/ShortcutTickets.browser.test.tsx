import type { ContextType } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { deferred } from "../../tests/deferred";
import type { findEpisode } from "./commands";
import type { Shortcut, Resolution } from "../../lib/shortcut";
import { ViewingContext } from "../settings/viewing";
import { WhereToWatch } from "../streaming/WhereToWatch";
import { market } from "../streaming/viewing-fixture";
import type { ViewingTarget } from "../streaming/viewing-target";

const resolve = vi.hoisted(() => vi.fn<typeof findEpisode>());
vi.mock("./commands", () => ({ findEpisode: resolve }));

const title = "Paper Moon";
const next: ViewingTarget = {
  title,
  addedAt: "2026-01-01T00:00:00.000Z",
  episode: { id: 17, season: 1, episode: 7, name: "The ferry" },
  upcoming: null,
  completed: false,
};
const origin = "https://moon.example";
const service: Shortcut = {
  id: "11111111-2222-4333-8444-555555555555",
  name: "Moon",
  origin,
  mode: "episode",
  search: origin + "/find?q={query}",
};
const find = page.getByRole("button", { name: "Find S01E07 on Moon" });
const ownSearch = page.getByRole("link", { name: /Search Moon/ });
const exact = {
  kind: "episode",
  links: [{ label: "The ferry", href: origin + "/episode/7" }],
} as const satisfies Resolution;
const open = page.getByRole("button", { name: "Where to watch " + title });
let cleanup: () => void;
afterEach(() => {
  cleanup();
  resolve.mockReset();
});

const featured = { ...service, search: undefined };
const choices = {
  kind: "choices",
  links: [
    { label: "Season 2 Episode 1", href: origin + "/12" },
    { label: "Season 2 Episode 2", href: origin + "/13" },
  ],
} as const satisfies Resolution;
const ticket = page.getByRole("region", { name: "My shortcuts" });
const follow = ticket.getByRole("link", { name: "Open S01E07 on Moon" });
const web = ticket.getByRole("link", { name: "Search Google for S01E07 on Moon" });
const review = ticket.getByRole("button", { name: "Review matches on Moon" });

function settled(element: Element) {
  return Promise.all(element.getAnimations({ subtree: true }).map((m) => m.finished));
}

type Viewing = ContextType<typeof ViewingContext>;
type Overrides = Partial<
  Pick<Viewing, "shortcuts" | "autoLookup" | "loading" | "shortcutsLoading">
>;
function render({
  shortcuts = [service],
  shortcutsOnly = false,
  ...preferences
}: Overrides & { shortcutsOnly?: boolean } = {}) {
  const readTarget = vi.fn<NonNullable<Viewing["readTarget"]>>().mockResolvedValue(next);
  const load = vi.fn(() => Promise.resolve({}));
  const reportDirectory = vi.fn(() => Promise.resolve());
  const viewing = {
    ...market,
    shortcuts,
    readTarget,
    reportDirectory,
    shortcutsLoading: false,
    ...preferences,
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  function show(update: Overrides = {}) {
    flushSync(() => {
      root.render(
        <ViewingContext.Provider value={{ ...viewing, ...update }}>
          <WhereToWatch id={2} title={title} load={load} shortcutsOnly={shortcutsOnly} />
        </ViewingContext.Provider>,
      );
    });
  }
  show();
  return { readTarget, load, reportDirectory, show };
}

it("offers one scoped episode search without a separate homepage or regional catalog", async () => {
  const { load } = render({ shortcuts: [featured], shortcutsOnly: true });
  resolve.mockResolvedValue({ kind: "search", links: [] });
  await open.click();
  await expect.element(web).toHaveAttribute("rel", "noreferrer");
  const query = new URL(web.element().getAttribute("href") ?? "").searchParams.get("q");
  expect(query).toContain("site:moon.example");
  expect(query).toContain("Paper Moon");
  expect(query).toContain('"season 1" "episode 7"');
  expect(resolve).toHaveBeenCalledExactlyOnceWith(
    service.id,
    expect.objectContaining({ title, season: 1, episode: 7 }),
    expect.any(AbortSignal),
    featured,
    true,
  );
  expect(ticket.getByRole("link").elements()).toHaveLength(1);
  expect(ticket.getByRole("button").elements()).toHaveLength(0);
  expect(load).not.toHaveBeenCalled();
});

it("replaces a scoped search with a verified featured episode", async () => {
  render({ shortcuts: [featured], shortcutsOnly: true });
  resolve.mockResolvedValue(exact);
  await open.click();
  await expect.element(follow).toHaveAttribute("href", origin + "/episode/7");
  expect(ticket.getByRole("link").elements()).toHaveLength(1);
  expect(web.query()).toBeNull();
});

it("keeps only the scoped search if a shortcut has no template and the episode is disputed", async () => {
  const { readTarget } = render({ shortcuts: [featured], shortcutsOnly: true });
  readTarget.mockResolvedValue({ ...next, ambiguous: true });
  await open.click();
  await expect
    .element(page.getByRole("link", { name: "Search Google for Paper Moon on Moon" }))
    .toBeVisible();
  expect(ticket.getByRole("link").elements()).toHaveLength(1);
  expect(ticket.getByRole("button").elements()).toHaveLength(0);
  expect(resolve).not.toHaveBeenCalled();
});

it("looks up the named episode on opening and offers only its link without navigating", async () => {
  const pending = deferred<Resolution>();
  resolve.mockReturnValue(pending.promise);
  const { load } = render();
  load.mockRejectedValue(Error("no listing"));
  expect(resolve).not.toHaveBeenCalled();
  const here = location.href;
  await open.click();
  await expect.element(page.getByText("Couldn’t check streaming services.")).toBeVisible();
  await expect.element(page.getByText(/Finding the episode/)).toBeVisible();
  await expect.poll(() => resolve.mock.calls.length).toBe(1);
  expect(resolve).toHaveBeenCalledExactlyOnceWith(
    service.id,
    { showId: 2, title, season: 1, episode: 7, name: "The ferry" },
    expect.any(AbortSignal),
    service,
    true,
  );
  expect(find.query()).toBeNull();
  expect(ticket.getByRole("link").elements()).toHaveLength(0);
  ticket.getByRole("button", { name: "Cancel" }).element().focus();
  pending.resolve(exact);
  await expect.element(follow).toHaveAttribute("href", origin + "/episode/7");
  await expect.element(follow).toHaveAttribute("target", "_blank");
  await expect.element(follow).toHaveAttribute("rel", "noreferrer");
  await expect.element(follow).toHaveFocus();
  expect(ticket.getByRole("link").elements()).toHaveLength(1);
  expect(ticket.getByRole("button").elements()).toHaveLength(0);
  expect(location.href).toBe(here);
});

it("prefers a verified series over an unconfirmed episode search", async () => {
  render();
  resolve.mockResolvedValue({
    kind: "series",
    links: [{ label: title, href: origin + "/series" }],
  });
  await open.click();
  const seriesLink = ticket.getByRole("link", { name: "Open series on Moon" });
  await expect.element(seriesLink).toHaveAttribute("href", origin + "/series");
  expect(ticket.getByRole("link").elements()).toHaveLength(1);
  expect(ownSearch.query()).toBeNull();
});

it("offers the configured search directly on failure without exposing details", async () => {
  render();
  resolve.mockRejectedValue(Error("private details"));
  await open.click();
  await expect.element(ownSearch).toHaveAttribute("href", origin + "/find?q=Paper%20Moon%20S01E07");
  expect(page.getByText(/private details/).query()).toBeNull();
  expect(ticket.getByRole("link").elements()).toHaveLength(1);
});

it("requires review before offering any ambiguous match and identifies site numbering", async () => {
  render();
  resolve.mockResolvedValue(choices);
  await open.click();
  await expect.element(review).toHaveAttribute("aria-expanded", "false");
  expect(ticket.getByRole("link").elements()).toHaveLength(0);
  review.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(review).toHaveAttribute("aria-expanded", "true");
  for (const { label, href } of choices.links) {
    await expect
      .element(ticket.getByRole("link", { name: label + " on Moon" }))
      .toHaveAttribute("href", href);
  }
  expect(follow.query()).toBeNull();
  await review.click();
  await expect.element(review).toHaveFocus();
  await expect.element(review).toHaveAttribute("aria-expanded", "false");
  expect(ticket.getByRole("link").elements()).toHaveLength(0);
});

it("sends no episode data if numbering is disputed", async () => {
  const { readTarget } = render();
  readTarget.mockResolvedValue({ ...next, ambiguous: true });
  resolve.mockResolvedValue({ kind: "search", links: [] });
  await open.click();
  await expect.element(ownSearch).toHaveAttribute("href", origin + "/find?q=Paper%20Moon");
  expect(resolve).toHaveBeenCalledExactlyOnceWith(
    service.id,
    { title, showId: 2 },
    expect.any(AbortSignal),
    service,
    true,
  );
});

it("only starts on request in manual mode and ignores rapid reactivation", async () => {
  render({ autoLookup: false });
  const pending = deferred<Resolution>();
  resolve.mockReturnValue(pending.promise);
  await open.click();
  await expect.element(find).toBeVisible();
  expect(resolve).not.toHaveBeenCalled();
  const trigger = find.element();
  if (!(trigger instanceof HTMLButtonElement)) throw Error("Missing search button");
  trigger.click();
  trigger.click();
  await expect.poll(() => resolve.mock.calls.length).toBe(1);
  expect(resolve).toHaveBeenCalledExactlyOnceWith(
    service.id,
    expect.objectContaining({ episode: 7 }),
    expect.any(AbortSignal),
    service,
    false,
  );
  pending.resolve(exact);
  await expect.element(follow).toBeVisible();
});

it("cancels explicitly, focuses direct search and discards the delayed reply", async () => {
  render();
  const pending = deferred<Resolution>();
  resolve.mockReturnValue(pending.promise);
  await open.click();
  await expect.poll(() => resolve.mock.calls.length).toBe(1);
  await ticket.getByRole("button", { name: "Cancel" }).click();
  expect(resolve.mock.calls[0]?.[2].aborted).toBe(true);
  await expect.element(ownSearch).toHaveFocus();
  pending.resolve(exact);
  await new Promise(requestAnimationFrame);
  await expect.element(ownSearch).toHaveAttribute("href", origin + "/find?q=Paper%20Moon%20S01E07");
  expect(follow.query()).toBeNull();
  expect(resolve).toHaveBeenCalledTimes(1);
});

it.each(["close", "refresh"])("aborts a pending search on %s", async (action) => {
  const { readTarget } = render();
  const pending = deferred<Resolution>();
  resolve.mockReturnValueOnce(pending.promise).mockResolvedValue({ kind: "search", links: [] });
  await open.click();
  await expect.poll(() => resolve.mock.calls.length).toBe(1);
  if (action === "close") {
    await userEvent.keyboard("{Escape}");
    await expect.element(open).toHaveFocus();
  } else {
    readTarget.mockResolvedValue({ ...next, episode: null });
    document.dispatchEvent(new Event("visibilitychange"));
    const refresh = page.getByRole("button", { name: "Refresh episode" });
    await expect.element(refresh).toBeVisible();
    expect(resolve).toHaveBeenCalledTimes(1);
    await refresh.click();
    await expect.element(ownSearch).toHaveAttribute("href", origin + "/find?q=Paper%20Moon");
    expect(resolve).toHaveBeenCalledTimes(2);
  }
  await expect.poll(() => resolve.mock.calls[0]?.[2].aborted).toBe(true);
  pending.resolve(exact);
  await new Promise(requestAnimationFrame);
  expect(page.getByRole("link", { name: /Open S01E07/ }).query()).toBeNull();
});

it("waits for the episode and current shortcut settings before resolving", async () => {
  const { readTarget, show } = render({ shortcutsLoading: true, shortcutsOnly: true });
  const progress = deferred<ViewingTarget>();
  readTarget.mockReturnValueOnce(progress.promise);
  resolve.mockResolvedValue(exact);
  await open.click();
  await expect.element(page.getByText(/Checking your progress/)).toBeVisible();
  expect(resolve).not.toHaveBeenCalled();
  progress.resolve(next);
  await expect.element(page.getByText(/Checking viewing settings/)).toBeVisible();
  expect(resolve).not.toHaveBeenCalled();
  show({ shortcutsLoading: false });
  await expect.element(follow).toBeVisible();
  expect(resolve).toHaveBeenCalledTimes(1);
});

it("withdraws a pending automatic lookup when the setting changes to manual", async () => {
  const { show } = render();
  const pending = deferred<Resolution>();
  resolve.mockReturnValue(pending.promise);
  await open.click();
  await expect.poll(() => resolve.mock.calls.length).toBe(1);
  show({ autoLookup: false });
  await expect.element(find).toBeVisible();
  expect(resolve.mock.calls[0]?.[2].aborted).toBe(true);
  pending.resolve(exact);
  await new Promise(requestAnimationFrame);
  expect(follow.query()).toBeNull();
  expect(resolve).toHaveBeenCalledTimes(1);
});

it("reuses an unchanged result after a foreground check but looks up again on reopening", async () => {
  const { readTarget } = render();
  resolve.mockResolvedValue(exact);
  await open.click();
  await expect.element(follow).toBeVisible();
  const progress = deferred<ViewingTarget>();
  readTarget.mockReturnValueOnce(progress.promise);
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(page.getByText(/Checking your progress/)).toBeVisible();
  expect(follow.query()).toBeNull();
  progress.resolve(next);
  await expect.element(follow).toBeVisible();
  expect(resolve).toHaveBeenCalledTimes(1);
  await userEvent.keyboard("{Escape}");
  await open.click();
  await expect.element(follow).toBeVisible();
  expect(resolve).toHaveBeenCalledTimes(2);
});

const manyServices = Array.from({ length: 6 }, (_, i) => ({
  ...service,
  id: service.id.slice(0, -1) + String(i),
  name: "Moon " + String(i),
}));

it("stops queued and active work while hidden and waits for fresh progress before resuming", async () => {
  const first = deferred<Resolution>();
  resolve.mockReturnValueOnce(first.promise).mockReturnValue(deferred<Resolution>().promise);
  const { readTarget } = render({ shortcuts: manyServices });
  await open.click();
  await expect.poll(() => resolve.mock.calls.length).toBe(3);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  try {
    document.dispatchEvent(new Event("visibilitychange"));
    first.resolve(exact);
    await new Promise(requestAnimationFrame);
    expect(resolve).toHaveBeenCalledTimes(3);
    expect(resolve.mock.calls.every(([, , signal]) => signal.aborted)).toBe(true);
  } finally {
    hidden.mockRestore();
    visibility.mockRestore();
  }
  const progress = deferred<ViewingTarget>();
  readTarget.mockReturnValueOnce(progress.promise);
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(page.getByText(/Checking your progress/)).toBeVisible();
  expect(resolve).toHaveBeenCalledTimes(3);
  progress.resolve(next);
  await expect.poll(() => resolve.mock.calls.length).toBe(6);
  expect(resolve.mock.calls.slice(3).map(([id]) => id)).toEqual(
    manyServices.slice(0, 3).map((s) => s.id),
  );
});

it("releases a slot after cancel even if the first lookup ignores abort", async () => {
  const first = deferred<Resolution>();
  resolve.mockReturnValueOnce(first.promise).mockReturnValue(deferred<Resolution>().promise);
  render({ shortcuts: manyServices });
  await open.click();
  await expect.poll(() => resolve.mock.calls.length).toBe(3);
  const group = ticket.getByRole("group", { name: "Moon 0" });
  await group.getByRole("button", { name: "Cancel" }).click();
  await expect.poll(() => resolve.mock.calls.length, { timeout: 1200 }).toBe(4);
  expect(resolve.mock.calls[3]?.[0]).toBe(manyServices[3]?.id);
  first.resolve(exact);
  await new Promise(requestAnimationFrame);
  await expect.element(group.getByRole("link", { name: "Search Moon 0" })).toBeVisible();
  expect(resolve).toHaveBeenCalledTimes(4);
});

it("times out a stalled lookup and ignores a late reply", async () => {
  const stalled = deferred<Resolution>();
  resolve.mockReturnValue(stalled.promise);
  const progress = deferred<ViewingTarget>();
  const { readTarget } = render();
  readTarget.mockReturnValueOnce(progress.promise);
  await open.click();
  await expect.element(page.getByText(/Checking your progress/)).toBeVisible();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    progress.resolve(next);
    await expect.poll(() => resolve.mock.calls.length, { timeout: 1200 }).toBe(1);
    const signal = resolve.mock.calls[0]?.[2];
    await vi.advanceTimersByTimeAsync(15000);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(signal?.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
  await expect.element(ownSearch).toBeVisible();
  stalled.resolve(exact);
  await new Promise(requestAnimationFrame);
  expect(follow.query()).toBeNull();
});

it("limits simultaneous automatic lookups and abandons queued services on close", async () => {
  const first = deferred<Resolution>();
  const remaining = deferred<Resolution>();
  resolve.mockReturnValueOnce(first.promise).mockReturnValue(remaining.promise);
  render({ shortcuts: manyServices });
  await open.click();
  await expect.poll(() => resolve.mock.calls.length).toBe(3);
  first.resolve(exact);
  await expect.poll(() => resolve.mock.calls.length).toBe(4);
  await userEvent.keyboard("{Escape}");
  await expect
    .poll(() => resolve.mock.calls.slice(1).every(([, , signal]) => signal.aborted))
    .toBe(true);
  remaining.resolve(exact);
  await new Promise(requestAnimationFrame);
  expect(resolve).toHaveBeenCalledTimes(4);
  expect(new Set(resolve.mock.calls.map(([id]) => id)).size).toBe(4);
});

it.each(["100%", "200%"])(
  "fits the entire search ticket at phone width and %s text",
  async (size) => {
    await page.viewport(360, 800);
    const previous = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = size;
    try {
      render({ shortcuts: [featured], shortcutsOnly: true });
      resolve.mockResolvedValue({ kind: "search", links: [] });
      await open.click();
      await expect.element(web).toBeVisible();
      await document.fonts.ready;
      await settled(page.getByRole("dialog").element());
      const control = web.element();
      const bounds = control.getBoundingClientRect();
      expect(bounds.width).toBeGreaterThanOrEqual(44);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
      expect(bounds.left).toBeGreaterThanOrEqual(0);
      expect(bounds.right).toBeLessThanOrEqual(innerWidth);
      expect(control.scrollWidth).toBeLessThanOrEqual(control.clientWidth + 1);
      expect(ticket.getByRole("link").elements()).toHaveLength(1);
    } finally {
      document.documentElement.style.fontSize = previous;
    }
  },
);

it("withdraws every stale destination if the saved service changed", async () => {
  render({ shortcutsOnly: true });
  resolve.mockResolvedValue({ kind: "changed", links: [] });
  await open.click();
  await expect.element(page.getByText(/Reopen Where to watch/)).toBeVisible();
  expect(page.getByRole("link").elements()).toHaveLength(0);
  expect(find.query()).toBeNull();
});

it.each([false, true])(
  "folds the strip back without an abrupt jump, reduced motion %s",
  async (reduced) => {
    const browser = cdp();
    await browser.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" }],
    });
    try {
      render();
      resolve.mockResolvedValue(choices);
      await open.click();
      await expect.element(review).toBeVisible();
      const panel = ticket.element();
      await settled(panel);
      const closed = panel.clientHeight;
      await review.click();
      await expect.element(ticket.getByRole("link", { name: /Season 2 Episode 1/ })).toBeVisible();
      await settled(panel);
      const expanded = panel.clientHeight;
      expect(expanded).toBeGreaterThan(closed);
      const toggle = review.element();
      if (!(toggle instanceof HTMLButtonElement)) throw Error("Missing close button");
      flushSync(() => {
        toggle.click();
      });
      expect(panel.clientHeight).toBe(reduced ? closed : expanded);
      await expect.poll(() => panel.clientHeight).toBe(closed);
    } finally {
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);

it("does not report private-only visits as regional directory research", async () => {
  const { readTarget, reportDirectory } = render({ shortcutsOnly: true });
  readTarget.mockImplementation((_id, _season, _choice, authorize) => {
    authorize?.("fixture", 5000);
    return Promise.resolve(next);
  });
  resolve.mockResolvedValue(exact);
  await open.click();
  await expect.element(page.getByRole("link", { name: /Open S01E07/ })).toBeVisible();
  expect(reportDirectory).not.toHaveBeenCalled();
});

it("keeps saved shortcuts usable while the viewing country is pending", async () => {
  const { load } = render({ loading: true });
  resolve.mockResolvedValue(exact);
  await open.click();
  await expect.element(page.getByText(/Checking viewing settings/)).toBeVisible();
  await expect.element(follow).toBeVisible();
  expect(load).not.toHaveBeenCalled();
});
