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

function render(shortcuts: Shortcut[] = [service], shortcutsOnly = false, locating = false) {
  const readTarget = vi
    .fn<NonNullable<ContextType<typeof ViewingContext>["readTarget"]>>()
    .mockResolvedValue(next);
  const load = vi.fn(() => Promise.resolve({}));
  const reportDirectory = vi.fn(() => Promise.resolve());
  const viewing = {
    ...market,
    shortcuts,
    readTarget,
    reportDirectory,
    loading: locating,
    shortcutsLoading: false,
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  flushSync(() => {
    root.render(
      <ViewingContext.Provider value={viewing}>
        <WhereToWatch id={2} title={title} load={load} shortcutsOnly={shortcutsOnly} />
      </ViewingContext.Provider>,
    );
  });
  return { readTarget, load, reportDirectory };
}

it("offers a scoped episode search and a separate homepage even without a regional catalog", async () => {
  const { load } = render([{ ...service, search: undefined }], true);
  await open.click();
  const home = page.getByRole("link", { name: "Open Moon homepage" });
  await expect.element(home).toHaveAttribute("href", origin);
  const search = page.getByRole("link", { name: /Search Google for .* on Moon/ });
  await expect.element(search).toHaveAttribute("rel", "noreferrer");
  const query = new URL(search.element().getAttribute("href") ?? "").searchParams.get("q");
  expect(query).toContain("site:moon.example");
  expect(query).toContain("Paper Moon");
  expect(query).toContain('"season 1" "episode 7"');
  expect(load).not.toHaveBeenCalled();
});

it("checks featured episodes only on request without disguising a scoped search as a native one", async () => {
  const shortcut = { ...service, search: undefined };
  render([shortcut], true);
  const web = page.getByRole("link", { name: "Search Google for S01E07 on Moon" });
  resolve.mockResolvedValueOnce({ kind: "search", links: [] }).mockResolvedValueOnce(exact);
  await open.click();
  await expect.element(web).toBeVisible();
  expect(resolve).not.toHaveBeenCalled();
  expect(find.query()).not.toBeNull();
  await find.click();
  await expect.element(page.getByText("No confirmed episode.")).toBeVisible();
  expect(resolve).toHaveBeenCalledExactlyOnceWith(
    service.id,
    expect.objectContaining({ title, season: 1, episode: 7 }),
    expect.any(AbortSignal),
    shortcut,
  );
  expect(ownSearch.query()).toBeNull();
  await expect.element(web).toBeVisible();
  await page.getByRole("button", { name: "Close search on Moon" }).click();
  await find.click();
  await expect
    .element(page.getByRole("link", { name: "Open S01E07 on Moon" }))
    .toHaveAttribute("href", origin + "/episode/7");
  await expect.element(web).toBeVisible();
});

it("keeps only the scoped search and homepage if a shortcut has no template and the episode is disputed", async () => {
  const { readTarget } = render([{ ...service, search: undefined }], true);
  readTarget.mockResolvedValue({ ...next, ambiguous: true });
  await open.click();
  await expect
    .element(page.getByRole("link", { name: "Search Google for Paper Moon on Moon" }))
    .toBeVisible();
  expect(page.getByRole("button", { name: /Find .* on Moon/ }).query()).toBeNull();
  expect(resolve).not.toHaveBeenCalled();
});

it("resolves the named episode only by request, showing a link without navigating", async () => {
  const pending = deferred<Resolution>();
  resolve.mockReturnValue(pending.promise);
  const { load } = render();
  load.mockRejectedValue(Error("no listing"));
  await open.click();
  await expect.element(page.getByText("Couldn’t check streaming services.")).toBeVisible();
  expect(resolve).not.toHaveBeenCalled();
  await find.click();
  await expect.element(page.getByText(/Finding the episode/)).toBeVisible();
  await expect.poll(() => resolve.mock.calls.length).toBe(1);
  expect(resolve).toHaveBeenCalledExactlyOnceWith(
    service.id,
    {
      showId: 2,
      title,
      season: 1,
      episode: 7,
      name: "The ferry",
    },
    expect.any(AbortSignal),
    service,
  );
  pending.resolve(exact);
  const follow = page.getByRole("link", { name: "Open S01E07 on Moon" });
  await expect.element(follow).toHaveAttribute("href", origin + "/episode/7");
  await expect.element(follow).toHaveAttribute("target", "_blank");
  await expect.element(follow).toHaveAttribute("rel", "noreferrer");
  expect(ownSearch.query()).toBeNull();
});

it("keeps a direct search on a series-only match and a failed retry", async () => {
  render();
  resolve.mockResolvedValueOnce({
    kind: "series",
    links: [{ label: title, href: origin + "/series" }],
  });
  await open.click();
  await find.click();
  const seriesLink = page.getByRole("link", { name: /Open series/ });
  await expect.element(seriesLink).toHaveAttribute("href", origin + "/series");
  await expect.element(ownSearch).toHaveAttribute("href", origin + "/find?q=Paper%20Moon%20S01E07");
  await page.getByRole("button", { name: "Close search on Moon" }).click();
  resolve.mockRejectedValueOnce(Error("private details"));
  await find.click();
  await expect.element(page.getByText(/Couldn’t check this site/)).toBeVisible();
  expect(page.getByText(/private details/).query()).toBeNull();
  await expect.element(ownSearch).toBeVisible();
  expect(seriesLink.query()).toBeNull();
});

it("identifies the site numbers on choices and retains manual search", async () => {
  render();
  resolve.mockResolvedValue({
    kind: "choices",
    links: [
      { label: "Season 2 Episode 1", href: origin + "/12" },
      { label: "Season 2 Episode 2", href: origin + "/13" },
    ],
  });
  await open.click();
  await find.click();
  await expect
    .element(page.getByRole("link", { name: /Season 2 Episode 1/ }))
    .toHaveAttribute("href", origin + "/12");
  await expect
    .element(page.getByRole("link", { name: /Season 2 Episode 2/ }))
    .toHaveAttribute("href", origin + "/13");
  await expect.element(ownSearch).toBeVisible();
});

it("sends no episode data if numbering is disputed", async () => {
  const { readTarget } = render();
  readTarget.mockResolvedValue({ ...next, ambiguous: true });
  resolve.mockResolvedValue({ kind: "search", links: [] });
  await open.click();
  await page.getByRole("button", { name: "Find Paper Moon on Moon" }).click();
  await expect.element(ownSearch).toHaveAttribute("href", origin + "/find?q=Paper%20Moon");
  expect(resolve).toHaveBeenCalledExactlyOnceWith(
    service.id,
    { title, showId: 2 },
    expect.any(AbortSignal),
    service,
  );
});

it("ignores rapid reactivation, cancels explicitly and discards the first reply", async () => {
  render();
  const pending = deferred<Resolution>();
  resolve.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ kind: "search", links: [] });
  await open.click();
  await expect.element(find).toBeVisible();
  const trigger = find.element();
  if (!(trigger instanceof HTMLButtonElement)) throw Error("Missing search button");
  trigger.click();
  trigger.click();
  await expect.poll(() => resolve.mock.calls.length).toBe(1);
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(resolve.mock.calls[0]?.[2].aborted).toBe(true);
  await expect.element(find).toHaveFocus();
  await find.click();
  await expect.element(ownSearch).toBeVisible();
  pending.resolve(exact);
  await new Promise(requestAnimationFrame);
  await expect.element(ownSearch).toBeVisible();
});

it.each(["close", "refresh"])("aborts a pending search on %s", async (action) => {
  const { readTarget } = render();
  const pending = deferred<Resolution>();
  resolve.mockReturnValue(pending.promise);
  await open.click();
  await find.click();
  await expect.poll(() => resolve.mock.calls.length).toBe(1);
  if (action === "close") {
    await userEvent.keyboard("{Escape}");
  } else {
    readTarget.mockResolvedValue({ ...next, episode: null });
    document.dispatchEvent(new Event("visibilitychange"));
    await page.getByRole("button", { name: "Refresh episode" }).click();
    await expect
      .element(page.getByRole("button", { name: "Find Paper Moon on Moon" }))
      .toBeVisible();
  }
  await expect.poll(() => resolve.mock.calls[0]?.[2].aborted).toBe(true);
  pending.resolve(exact);
  await new Promise(requestAnimationFrame);
  expect(page.getByRole("link", { name: /Open S01E07/ }).query()).toBeNull();
});

it("keeps search and homepage on the same fitted ticket at phone width", async () => {
  await page.viewport(360, 800);
  render([{ ...service, search: undefined }], true);
  await open.click();
  const web = page.getByRole("link", { name: /Search .* on Moon/ });
  const home = page.getByRole("link", { name: "Open Moon homepage" });
  await expect.element(web).toBeVisible();
  await document.fonts.ready;
  const left = web.element().getBoundingClientRect();
  expect(find.query()).not.toBeNull();
  const lookup = find.element().getBoundingClientRect();
  expect(lookup.width).toBeGreaterThanOrEqual(44);
  expect(Math.abs(lookup.right - left.left)).toBeLessThan(1);
  const right = home.element().getBoundingClientRect();
  expect(Math.abs(left.right - right.left)).toBeLessThan(1);
  expect(Math.abs(left.top - right.top)).toBeLessThan(1);
  expect(Math.abs(left.bottom - right.bottom)).toBeLessThan(1);
  expect(right.width).toBeGreaterThanOrEqual(44);
  expect(right.right).toBeLessThan(innerWidth);
});

it("wraps Google and home below the episode lookup when phone text is enlarged", async () => {
  await page.viewport(360, 800);
  const previous = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  try {
    render([{ ...service, search: undefined }], true);
    await open.click();
    await expect.element(find).toBeVisible();
    await document.fonts.ready;
    const lookup = find.element().getBoundingClientRect();
    const web = page
      .getByRole("link", { name: "Search Google for S01E07 on Moon" })
      .element()
      .getBoundingClientRect();
    const home = page
      .getByRole("link", { name: "Open Moon homepage" })
      .element()
      .getBoundingClientRect();
    expect(web.top).toBeGreaterThanOrEqual(lookup.bottom);
    expect(web.right).toBeLessThanOrEqual(home.left);
    expect(home.right).toBeLessThanOrEqual(innerWidth);
    expect(home.width).toBeGreaterThanOrEqual(44);
  } finally {
    document.documentElement.style.fontSize = previous;
  }
});

it("withdraws every stale destination if the saved service changed", async () => {
  render([service], true);
  resolve.mockResolvedValue({ kind: "changed", links: [] });
  await open.click();
  await find.click();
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
      resolve.mockResolvedValue(exact);
      await open.click();
      await expect.element(find).toBeVisible();
      const ticket = page.getByRole("region", { name: "My shortcuts" }).element();
      const closed = ticket.clientHeight;
      await find.click();
      await expect.element(page.getByRole("link", { name: /Open S01E07/ })).toBeVisible();
      await Promise.all(ticket.getAnimations({ subtree: true }).map((m) => m.finished));
      const expanded = ticket.clientHeight;
      expect(expanded).toBeGreaterThan(closed);
      const toggle = page.getByRole("button", { name: "Close search on Moon" }).element();
      if (!(toggle instanceof HTMLButtonElement)) throw Error("Missing close button");
      flushSync(() => {
        toggle.click();
      });
      expect(ticket.clientHeight).toBe(reduced ? closed : expanded);
      await expect.poll(() => ticket.clientHeight).toBe(closed);
    } finally {
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);

it("does not report private-only visits as regional directory research", async () => {
  const { readTarget, reportDirectory } = render([service], true);
  readTarget.mockImplementation((_id, _season, _choice, authorize) => {
    authorize?.("fixture", 5000);
    return Promise.resolve(next);
  });
  resolve.mockResolvedValue(exact);
  await open.click();
  await find.click();
  await expect.element(page.getByRole("link", { name: /Open S01E07/ })).toBeVisible();
  expect(reportDirectory).not.toHaveBeenCalled();
});

it("keeps saved shortcuts usable while the viewing country is pending", async () => {
  const { load } = render([service], false, true);
  await open.click();
  await expect.element(page.getByText(/Checking viewing settings/)).toBeVisible();
  await expect.element(find).toBeVisible();
  expect(load).not.toHaveBeenCalled();
});
