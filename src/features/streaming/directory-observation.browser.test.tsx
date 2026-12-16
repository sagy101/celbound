import { deferred } from "../../tests/deferred";
import { invalidateDiscoverEditions } from "../discover/edition-cache";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ViewingContext } from "../settings/viewing";
import { WhereToWatch } from "./WhereToWatch";
import type { Listings } from "./listings";
import type { StreamingEvent } from "../research/streaming-event";
import { market } from "./viewing-fixture";
import "../../ui/tokens.css";

const open = page.getByRole("button", { name: /Where to watch Paper Moon/ });
const guide = page.getByRole("link", { name: "Open TMDB guide" });
const offers: Listings = {
  US: {
    link: "https://example.test/guide",
    offers: [
      {
        label: "Subscription",
        services: ["Netflix"],
        providers: [{ id: 8, name: "Netflix", logo: null }],
      },
    ],
  },
};
let cleanup: () => void;
afterEach(() => {
  cleanup();
});
function render(grant: string | null, loadSeason: () => Promise<Listings>, activeForMs = 60_000) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const events: StreamingEvent[] = [];
  const reportDirectory = vi.fn((proof: string, event: StreamingEvent) => {
    expect(proof).toBe("opening");
    events.push(event);
    return Promise.resolve();
  });
  let proof = grant;
  const preferences = {
    ...market,
    services: [8],
    reportDirectory,
    loadSeason,
    resolveSeries: () => Promise.resolve({ 8: "https://example.test/title" }),
    readTarget: (
      _id: number,
      _season?: number,
      _choice?: object,
      authorize?: (grant: string | null, activeForMs: number) => void,
    ) => {
      authorize?.(proof, activeForMs);
      proof = "later";
      return Promise.resolve({
        title: "Paper Moon",
        addedAt: "2026-01-01",
        completed: false,
        upcoming: null,
        episode: { id: 3, season: 1, episode: 2, name: "Ferry" },
      });
    },
  };
  const load = vi.fn(() => Promise.resolve(offers));
  flushSync(() => {
    root.render(
      <ViewingContext value={preferences}>
        <WhereToWatch title="Paper Moon" id={7} load={load} />
      </ViewingContext>,
    );
  });
  cleanup = () => {
    root.unmount();
    container.remove();
  };
  return { events, reportDirectory, load };
}

it("observes coarse availability and deliberate link activation without recording service or search details", async () => {
  const load = vi.fn(() => Promise.resolve(offers));
  const { events } = render("opening", load);
  await open.click();
  const provider = page.getByRole("link", { name: "Open series on Netflix" });
  await expect.element(provider).toBeVisible();
  document.dispatchEvent(new Event("visibilitychange"));
  for (const link of [
    provider,
    page.getByRole("link", { name: /Search Google for Paper Moon.*on Netflix/ }),
    guide,
  ]) {
    document.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
      },
      { once: true },
    );
    await link.click();
  }
  expect(load).toHaveBeenCalledOnce();
  await expect.poll(() => events.length).toBe(5);
  expect(events).toEqual(
    [
      { action: "open" },
      { action: "listings", scope: "season", outcome: "listed", subscriptionMatch: true },
      { action: "link", destination: "provider" },
      { action: "link", destination: "episode-search" },
      { action: "link", destination: "guide" },
    ].map((observation) => ({ kind: "streaming", tmdbId: 7, observation })),
  );
});
it("an off opening stays off across a progress refresh", async () => {
  const { reportDirectory } = render(null, () => Promise.resolve(offers));
  await open.click();
  await expect.element(guide).toBeVisible();
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(guide).toBeVisible();
  document.addEventListener(
    "click",
    (event) => {
      event.preventDefault();
    },
    { once: true },
  );
  await guide.click();
  expect(reportDirectory).not.toHaveBeenCalled();
});
it("distinguishes listing errors, missing season, and series fallback without new reads", async () => {
  const loadSeason = vi
    .fn<() => Promise<Listings>>()
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue({});
  const { events, load } = render("opening", loadSeason);
  await open.click();
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("button", { name: "Check series listings" }).click();
  await expect.element(guide).toBeVisible();
  expect(loadSeason).toHaveBeenCalledTimes(2);
  expect(load).toHaveBeenCalledOnce();
  await expect.poll(() => events.length).toBe(4);
  expect(events.map((e) => e.observation)).toEqual([
    { action: "open" },
    { action: "listings", scope: "season", outcome: "error", subscriptionMatch: null },
    { action: "listings", scope: "season", outcome: "unlisted", subscriptionMatch: null },
    { action: "listings", scope: "series", outcome: "listed", subscriptionMatch: true },
  ]);
});

it("declines consent that started after the opening even without a tab notification", async () => {
  const { events } = render("opening", () => Promise.resolve(offers), 0);
  await open.click();
  await expect.element(guide).toBeVisible();
  expect(events).toEqual([]);
});

it("suppresses a pending lookup and later links on settings changes without closing the directory", async () => {
  const pending = deferred<Listings>();
  const { events } = render("opening", () => pending.promise);
  await open.click();
  await expect.poll(() => events.length).toBe(1);
  invalidateDiscoverEditions();
  pending.resolve(offers);
  await expect.element(guide).toBeVisible();
  document.addEventListener(
    "click",
    (event) => {
      event.preventDefault();
    },
    { once: true },
  );
  await guide.click();
  expect(events.map((e) => e.observation.action)).toEqual(["open"]);
});

it("excludes scripted opens", async () => {
  const { events } = render("opening", () => Promise.resolve(offers));
  open.element().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  await expect.element(guide).toBeVisible();
  expect(events).toEqual([]);
});

it("skips scripted and cancelled links but includes a keyboard activation", async () => {
  const { events } = render("opening", () => Promise.resolve(offers));
  await open.click();
  await expect.element(guide).toBeVisible();
  const prevent = (event: Event) => {
    event.preventDefault();
  };
  document.addEventListener("click", prevent, { once: true });
  guide.element().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  guide.element().addEventListener("click", prevent, { once: true });
  await guide.click();
  document.addEventListener("click", prevent, { once: true });
  guide.element().focus();
  await userEvent.keyboard("{Enter}");
  expect(events.map((e) => e.observation.action)).toEqual(["open", "listings", "link"]);
});
