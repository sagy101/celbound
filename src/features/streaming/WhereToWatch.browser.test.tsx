import { deferred } from "../../tests/deferred";
import { expectCompactTargets, expectFocusedLink } from "../../tests/compact-target";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { WhereToWatch } from "./WhereToWatch";
import type { Listings } from "./listings";
import "../../ui/tokens.css";
import { useDirectoryActivity, ViewingContext } from "../settings/viewing";
import type { ContextType } from "react";
import { market } from "./viewing-fixture";
import { episode, series } from "../show/components/catalog-fixture";
import { viewingTarget } from "./viewing-target";

const offers = {
  US: {
    link: "https://www.themoviedb.org/tv/2/watch?locale=US",
    offers: [{ label: "Free", services: ["Example TV"] }],
  },
};
let cleanup: () => void;
const settings = page.getByRole("button", { name: "Open Settings" });
const closeButton = page.getByRole("button", { name: "Close", exact: true });
const guide = page.getByRole("link", { name: "Open TMDB guide" });
const open = page.getByRole("button", { name: /Where to watch Paper Moon/ });
function render(
  load: (id: number) => Promise<Listings>,
  initial: ContextType<typeof ViewingContext> = market,
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  function update(value: ContextType<typeof ViewingContext>, id = 2) {
    flushSync(() => {
      root.render(
        <ViewingContext.Provider value={value}>
          <WhereToWatch
            id={id}
            title="Paper Moon and the Unexpected Journey Across the Inland Sea"
            load={load}
          />
        </ViewingContext.Provider>,
      );
    });
  }
  update(initial);
  cleanup = () => {
    root.unmount();
    container.remove();
  };
  return update;
}
afterEach(() => {
  cleanup();
});
it("loads on demand once, retains focus, discloses attribution and separates countries", async () => {
  let finish: (value: Listings) => void = () => {
    throw Error("Pending");
  };
  const load = vi.fn(
    () =>
      new Promise<Listings>((resolve) => {
        finish = resolve;
      }),
  );
  await page.viewport(320, 640);
  const update = render(load, { ...market, country: "IL" });
  expect(load).not.toHaveBeenCalled();
  await open.click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Checking streaming services…");
  const close = page.getByRole("button", { name: "Close" }).element();
  expectCompactTargets("Close");
  const dialog = page.getByRole("dialog");
  expect(dialog.getByRole("button").all()).toHaveLength(1);
  expect(dialog.element().textContent).not.toContain("Israel");
  const words = document.createRange();
  words.selectNodeContents(close);
  expect(words.getClientRects()).toHaveLength(1);
  await userEvent.keyboard("{Escape}");
  await expect.element(open).toHaveFocus();
  await open.click();
  expect(load).toHaveBeenCalledExactlyOnceWith(2);
  finish(offers);
  await expect.element(page.getByText(/No listings in your region/)).toBeVisible();
  expect(page.getByRole("combobox").all()).toHaveLength(0);
  update(market);
  expect(load).toHaveBeenCalledOnce();
  await expect.element(page.getByText("Example TV")).toBeVisible();
  expect(dialog.getByRole("button").all()).toHaveLength(1);
  expect(dialog.element().textContent).not.toContain("United States");
  await expect.element(page.getByText(/JustWatch/)).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect.element(open).toHaveFocus();
});
it("shows a recoverable error when the lookup fails, then handles a title with no providers", async () => {
  const load = vi
    .fn<(id: number) => Promise<Listings>>()
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue({});
  render(load);
  await open.click();
  await expect.element(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.element(page.getByText(/No listings/)).toBeVisible();
  expect(load).toHaveBeenCalledTimes(2);
});

it.each([false, true])(
  "prints the selected country's services and announces the replacement, reduced %s",
  async (reduced) => {
    const browser = cdp();
    await browser.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" }],
    });
    try {
      const update = render(() => Promise.resolve(offers), { ...market, country: "IL" });
      await open.click();

      const results = page.getByRole("status");
      expect(results.element().textContent).toContain("No listings in your region");
      closeButton.element().focus();
      update(market);
      expect(results.element().textContent).toContain("Example TV");
      expect(results.element().getAnimations({ subtree: true }).length > 0).toBe(!reduced);
      await expect.element(guide).toHaveAttribute("href", offers.US.link);
      update({ ...market, country: "IL" });
      expect(results.element().textContent).toContain("No listings in your region");
      await expect.element(closeButton).toHaveFocus();
      expect(page.getByRole("link").all()).toHaveLength(0);
    } finally {
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);

it.each([
  [360, 800],
  [800, 360],
])("keeps the listings link reachable after a country switch at %i × %i", async (width, height) => {
  await page.viewport(width, height);
  const update = render(() => Promise.resolve(offers), { ...market, country: "IL" });
  const previous = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  try {
    await open.click();
    await document.fonts.ready;
    const heading = page.getByRole("heading").element().getBoundingClientRect();
    const close = page
      .getByRole("button", { name: "Close", exact: true })
      .element()
      .getBoundingClientRect();
    expect(close.top).toBeCloseTo(heading.top, 0);
    await expect.element(closeButton).toHaveFocus();
    update(market);
    await expect.element(guide).toHaveAttribute("href", offers.US.link);
    await userEvent.tab();
    const box = expectFocusedLink(guide.element(), offers.US.link);
    const dialog = page.getByRole("dialog").element().getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(dialog.top);
    expect(box.bottom).toBeLessThanOrEqual(dialog.bottom);
    await expect.element(guide).toHaveAttribute("target", "_blank");
    await expect.element(guide).toHaveAttribute("rel", "noreferrer");
    await userEvent.tab({ shift: true });
    await expect.element(closeButton).toHaveFocus();
    update({ ...market, country: "IL" });
    await expect.element(guide).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(open).toHaveFocus();
  } finally {
    document.documentElement.style.fontSize = previous;
  }
});

it("recovers keyboard focus during automatic recovery and a later country change", async () => {
  const update = render(() => Promise.resolve(offers), { ...market, error: true });
  await open.click();
  await userEvent.tab();
  await expect.element(settings).toHaveFocus();
  update(market);
  await expect.element(guide).toBeVisible();
  expect(document.activeElement).toBe(closeButton.element());
  await userEvent.tab();
  await expect.element(guide).toHaveFocus();
  update({ ...market, services: [8] });
  await expect.element(guide).toHaveFocus();
  update({ ...market, country: "IL" });
  await expect.element(guide).not.toBeInTheDocument();
  expect(document.activeElement).toBe(closeButton.element());
  await userEvent.keyboard("{Escape}");
  await expect.element(open).toHaveFocus();
});

it("offers Settings only for recovery and returns focus to Close when the action disappears", async () => {
  const load = vi.fn().mockResolvedValue(offers);
  const editor = document.createElement("dialog");
  document.body.append(editor);
  const value = {
    ...market,
    country: null,
    openSettings: () => {
      editor.showModal();
    },
  };
  const update = render(load, value);
  try {
    await open.click();
    expect(load).not.toHaveBeenCalled();
    await expect.element(page.getByText(/Choose your viewing country/)).toBeVisible();
    expect(settings.element().getAttribute("aria-haspopup")).toBe("dialog");
    await settings.click();
    expect(document.querySelectorAll("dialog:modal")).toHaveLength(2);
    update(market);
    editor.close();
    await expect.element(closeButton).toHaveFocus();
    await expect.element(page.getByText("Example TV")).toBeVisible();
    await expect.element(settings).not.toBeInTheDocument();
    update({ ...market, loading: true });
    await expect.element(page.getByRole("status")).toHaveTextContent("Checking viewing settings…");
    expect(page.getByRole("link").all()).toHaveLength(0);
    await expect.element(settings).not.toBeInTheDocument();
    update({ ...value, error: true });
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("Couldn’t load viewing settings.");
    expect(page.getByRole("link").all()).toHaveLength(0);
    await settings.click();
    expect(editor.open).toBe(true);
    expect(load).toHaveBeenCalledExactlyOnceWith(2);
  } finally {
    editor.remove();
  }
});

it("shows only the current country and series after overlapping requests", async () => {
  let finish!: (data: Listings) => void;
  const load = vi
    .fn<(id: number) => Promise<Listings>>()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValue({
      CA: {
        link: "https://www.themoviedb.org/tv/3/watch?locale=CA",
        offers: [{ label: "Free", services: ["Canada TV"] }],
      },
    });
  const update = render(load);
  await open.click();
  update({ ...market, country: "CA" }, 3);
  expect(load.mock.calls).toEqual([[2], [3]]);
  await expect.element(page.getByText("Canada TV")).toBeVisible();
  finish(offers);
  await new Promise(requestAnimationFrame);
  await expect.element(page.getByText("Canada TV")).toBeVisible();
  update(market, 3);
  await expect.element(page.getByText(/No listings in your region/)).toBeVisible();
  expect(page.getByRole("link").all()).toHaveLength(0);
  expect(load.mock.calls).toEqual([[2], [3]]);
});

it("promotes only matching subscription IDs and separates add-ons and paid offers", async () => {
  const service = (id: number, name: string, logo: string | null = null) => ({ id, name, logo });
  const base = service(8, "Night TV", "/issue-cat.webp");
  const offer = (label: string, ...providers: ReturnType<typeof service>[]) => ({
    label,
    providers,
    services: providers.map((p) => p.name),
  });
  const listings = {
    US: {
      link: offers.US.link,
      offers: [
        offer("Subscription", service(12, "Night TV Channel"), service(11, "Night TV"), base),
        offer("Free", service(6, "City")),
        offer("With ads", service(7, "Bay")),
        offer("Rent", base),
        offer("Buy", service(2, "Buy Club")),
      ],
    },
  };
  const update = render(() => Promise.resolve(listings), { ...market, services: [8, 2] });
  await open.click();
  const results = page.getByRole("status");
  const labels = () => Array.from(results.element().querySelectorAll("dt"), (el) => el.textContent);
  await expect.element(guide).toBeVisible();
  expect(labels()).toEqual([
    "My services · Subscription",
    "Other subscriptions",
    "Free",
    "With ads",
    "Rent",
    "Buy",
  ]);
  expect(results.element().querySelector("dd")?.textContent).toBe("Night TV");
  const mark = results.element().querySelector("dd img");
  expect(mark?.getAttribute("src")).toBe("/issue-cat.webp");
  expect(mark?.getAttribute("alt")).toBe("");
  expect(results.element().querySelectorAll("dd")[1]?.textContent).toContain("Night TV Channel");
  expect(page.getByText("Night TV", { exact: true }).all()).toHaveLength(3);
  expect(page.getByRole("link").all()).toHaveLength(1);
  update(market);
  expect(labels()).toEqual(["Subscription", "Free", "With ads", "Rent", "Buy"]);
  update({ ...market, services: [2] });
  expect(labels()).toEqual(["Subscription", "Free", "With ads", "Rent", "Buy"]);
  await expect.element(page.getByText(/No subscription matches/)).toBeVisible();
});

it.each(["mouse", "touch"])("cannot redirect a held %s press on a new country", async (input) => {
  const jp = { ...offers.US, link: "https://www.themoviedb.org/tv/2/watch?locale=JP" };
  const update = render(() => Promise.resolve({ ...offers, JP: jp }));
  await open.click();
  await expect.element(guide).toHaveAttribute("href", offers.US.link);
  const opened: string[] = [];
  function record(event: MouseEvent) {
    if (event.target instanceof Element && event.target.closest("a")) {
      event.preventDefault();
      opened.push(guide.element().getAttribute("href") ?? "");
    }
  }
  document.addEventListener("click", record);
  try {
    const rect = guide.element().getBoundingClientRect();
    const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    const mouse = { ...point, button: "left" as const, clickCount: 1 };
    const browser = cdp();
    if (input === "touch") {
      await browser.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      await browser.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    } else await browser.send("Input.dispatchMouseEvent", { ...mouse, type: "mousePressed" });
    update({ ...market, country: "JP" });
    if (input === "touch") {
      await browser.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else await browser.send("Input.dispatchMouseEvent", { ...mouse, type: "mouseReleased" });
    expect(opened).toEqual([]);
    await guide.click();
    expect(opened).toEqual([jp.link]);
  } finally {
    document.removeEventListener("click", record);
    if (input === "touch")
      await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
  }
});

it("offers confirmed subscription series pages alongside the guide without carrying them across markets", async () => {
  const url = "https://www.netflix.com/title/12345678";
  const base = { id: 8, name: "Netflix", logo: null };
  const channel = { id: 999, name: "Crunchyroll Channel", logo: null };
  const listing = (label: string, providers: (typeof base)[]) => ({
    label,
    providers,
    services: providers.map(({ name }) => name),
  });
  const other = { ...offers.US, link: "https://www.themoviedb.org/tv/2/watch?locale=JP" };
  const listings = {
    US: {
      link: offers.US.link,
      offers: [listing("Subscription", [base, channel]), listing("Rent", [base])],
    },
    JP: other,
  };
  let finish!: (result: Record<number, string>) => void;
  const resolveSeries = vi.fn(
    () =>
      new Promise<Record<number, string>>((resolve) => {
        finish = resolve;
      }),
  );
  const preferences = { ...market, services: [8], resolveSeries };
  const update = render(() => Promise.resolve(listings), preferences);
  expect(resolveSeries).not.toHaveBeenCalled();
  await open.click();
  await expect.element(guide).toHaveAttribute("href", offers.US.link);
  await expect.element(page.getByText("Checking series links…")).toBeVisible();
  expect(resolveSeries).toHaveBeenCalledExactlyOnceWith(2);
  finish({ 8: url, 283: "https://www.crunchyroll.com/series/ABCDEF123" });
  const service = page.getByRole("link", { name: "Open series on Netflix" });
  await expect.element(service).toHaveAttribute("href", url);
  expect(page.getByRole("link").all()).toHaveLength(2);
  await expect.element(service).toHaveAttribute("target", "_blank");
  await expect.element(service).toHaveAttribute("rel", "noreferrer");
  service.element().focus();
  update({ ...preferences, country: "JP" });
  expect(document.activeElement).toBe(closeButton.element());
  await expect.element(guide).toHaveAttribute("href", other.link);
  expect(page.getByRole("link").all()).toHaveLength(1);
});

it("keeps the regional guide usable when the series registry fails", async () => {
  const offer = {
    label: "Subscription",
    services: ["Netflix"],
    providers: [{ id: 8, name: "Netflix", logo: null }],
  };
  const resolveSeries = vi.fn(() => Promise.reject(Error("Unavailable")));
  render(() => Promise.resolve({ US: { link: offers.US.link, offers: [offer] } }), {
    ...market,
    resolveSeries,
  });
  await open.click();
  await expect.element(page.getByText("Series links unavailable.")).toBeVisible();
  await expect.element(guide).toHaveAttribute("href", offers.US.link);
  expect(page.getByRole("link").all()).toHaveLength(1);
});

it("ignores conflicting service names and retains the listings credit", async () => {
  const offer = {
    label: "Subscription",
    services: ["Netflix", "Prime Video"],
    providers: [
      { id: 8, name: "Prime Video", logo: null },
      { id: 119, name: "Amazon Prime Video", logo: null },
    ],
  };
  const resolveSeries = vi.fn(() =>
    Promise.resolve({ 8: "https://www.netflix.com/title/12345678" }),
  );
  render(() => Promise.resolve({ US: { link: offers.US.link, offers: [offer] } }), {
    ...market,
    resolveSeries,
  });
  await open.click();
  await expect.element(guide).toBeVisible();
  await expect.poll(() => resolveSeries.mock.calls.length).toBe(1);
  await expect.element(page.getByText("Checking series links…")).not.toBeInTheDocument();
  expect(page.getByRole("link").all()).toHaveLength(1);
  await expect
    .element(page.getByText("Series listings by JustWatch", { exact: true }))
    .toBeVisible();
});

it("offers a scoped episode search alongside a verified series link and separates searches from verified local subscriptions", async () => {
  await page.viewport(360, 800);
  const netflix = { id: 8, name: "Netflix", logo: null };
  const offer = { label: "Subscription", services: ["Netflix"], providers: [netflix] };
  const loadSeason = vi.fn().mockResolvedValue({
    US: { link: offers.US.link, offers: [offer, { ...offer, label: "Buy" }] },
  });
  const series = vi.fn().mockResolvedValue({});
  const current = {
    ...market,
    services: [8],
    resolveSeries: () => Promise.resolve({ 8: "https://www.netflix.com/title/81564899" }),
    readTarget: () =>
      Promise.resolve({
        title: "Paper Moon",
        addedAt: "2026-01-02",
        episode: { id: 17, season: 2, episode: 7, name: "Letters" },
        upcoming: null,
        completed: false,
      }),
    loadSeason,
  };
  const update = render(series, current);
  await open.click();
  const search = page.getByRole("link", {
    name: /Search Google for Paper Moon, season 2 episode 7 on Netflix/i,
  });
  await expect.element(search).toBeVisible();
  await expect.element(search).toHaveAttribute("target", "_blank");
  await expect.element(search).toHaveAttribute("rel", "noreferrer");
  const href = new URL(search.element().getAttribute("href") ?? "");
  expect(href.origin).toBe("https://www.google.com");
  expect(href.searchParams.get("q")).toBe('site:netflix.com "Paper Moon" "season 2" "episode 7"');
  await expect.element(page.getByRole("link", { name: "Open series on Netflix" })).toBeVisible();
  expect(loadSeason).toHaveBeenCalledExactlyOnceWith({ id: 2, season: 2 });
  expect(series).not.toHaveBeenCalled();
  const dialog = page.getByRole("dialog").element();
  expect(dialog.textContent).not.toMatch(/Wikidata|Series IDs/i);
  await expect
    .element(page.getByText("Season listings by JustWatch", { exact: true }))
    .toBeVisible();
  expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
  expect(search.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  const previous = search.element();
  previous.focus();
  update({ ...current, country: "JP" });
  expect(previous.isConnected).toBe(false);
  await expect.element(search).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Open series on Netflix" }))
    .not.toBeInTheDocument();
  await expect.element(page.getByText(/Availability unconfirmed/)).toBeVisible();
  expect(document.activeElement).toBe(closeButton.element());
});

it("offers only an unconfirmed Crunchyroll search for the next aired gap when Israel has no listings", async () => {
  const show = series("Paper Moon", {
    tmdbId: 2,
    episodes: [
      episode(1, { showId: 2, watched: true }),
      episode(2, { showId: 2 }),
      episode(3, { showId: 2, watched: true }),
      episode(4, { showId: 2, airDate: "2027-01-01" }),
    ],
  });
  const load = vi.fn().mockResolvedValue({});
  const current = {
    ...market,
    country: "IL",
    services: [283],
    readTarget: () => Promise.resolve(viewingTarget(show, "2026-12-15")),
    loadSeason: vi.fn().mockResolvedValue({}),
    resolveSeries: vi
      .fn()
      .mockResolvedValue({ 283: "https://www.crunchyroll.com/series/ABC123456" }),
  };
  const update = render(load, current);
  await open.click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("Next unwatched")).toBeVisible();
  await expect.element(dialog.getByText("S01E02")).toBeVisible();
  await expect.element(dialog.getByText("Season listings by JustWatch")).toBeVisible();
  expect(current.loadSeason).toHaveBeenCalledExactlyOnceWith({ id: 2, season: 1 });
  const search = dialog.getByRole("link", {
    name: "Search Google for Paper Moon, season 1 episode 2 on Crunchyroll",
  });
  await expect.element(search).toBeVisible();
  await expect
    .element(dialog.getByText(/availability (?:is )?(?:unconfirmed|not confirmed)/i))
    .toBeVisible();
  await expect.element(search).toHaveAttribute("target", "_blank");
  await expect.element(search).toHaveAttribute("rel", "noreferrer");
  const href = new URL(search.element().getAttribute("href") ?? "");
  expect(href.origin + href.pathname).toBe("https://www.google.com/search");
  expect([...href.searchParams]).toEqual([
    ["q", 'site:crunchyroll.com "Paper Moon" "season 1" "episode 2"'],
  ]);
  expect(dialog.element().textContent).not.toMatch(
    /My services · Subscription|Open series|Play now/i,
  );
  expect(current.resolveSeries).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
  await dialog.getByRole("button", { name: "Check series listings" }).click();
  await expect.element(dialog.getByText("Series listings by JustWatch")).toBeVisible();
  expect(dialog.getByRole("link", { name: /on Crunchyroll/ }).all()).toHaveLength(1);
  await expect.element(search).toHaveAttribute("href", href.href);
  search.element().focus();
  update({ ...current, services: [] });
  expect(document.activeElement).toBe(closeButton.element());
  await expect.element(search).toBeVisible();
});

it.each([{ services: [] }, { services: [8, 119] }])(
  "offers a clearly scoped series search when caught up with no confirmed regional offers (%j)",
  async ({ services }) => {
    await page.viewport(360, 800);
    const readTarget = vi.fn().mockResolvedValue({
      title: "Paper Moon",
      addedAt: "2026-01-01",
      episode: null,
      upcoming: "2026-12-18",
      completed: false,
    });
    const loadSeason = vi.fn();
    render(vi.fn().mockResolvedValue({}), {
      ...market,
      services,
      country: "IL",
      readTarget,
      loadSeason,
    });
    await open.click();
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByText("Upcoming")).toBeVisible();
    const search = dialog.getByRole("link", {
      name: "Search Google for the series Paper Moon on Crunchyroll",
    });
    await expect.element(search).toBeVisible();
    expect(new URL(search.element().getAttribute("href") ?? "").searchParams.get("q")).toBe(
      'site:crunchyroll.com "Paper Moon"',
    );
    expect(dialog.element().textContent).not.toMatch(/S01E|Open series|Check again later/);
    await expect.element(dialog.getByText(/Search Google for this series/)).toBeVisible();
    expect(loadSeason).not.toHaveBeenCalled();
    expect(dialog.element().scrollWidth).toBeLessThanOrEqual(dialog.element().clientWidth);
  },
);

it.each([{ services: [] }, { services: [8] }])(
  "keeps a series search on a listed subscription with only a future episode (%j)",
  async ({ services }) => {
    const show = series("Paper Moon", {
      tmdbId: 2,
      episodes: [episode(24, { showId: 2, airDate: "2027-01-01" })],
    });
    const netflix = { id: 8, name: "Netflix", logo: null };
    const offer = { label: "Subscription", services: [netflix.name], providers: [netflix] };
    const load = () => Promise.resolve({ US: { link: offers.US.link, offers: [offer] } });
    render(load, {
      ...market,
      services,
      readTarget: () => Promise.resolve(viewingTarget(show, "2026-12-16")),
    });
    await open.click();
    await expect.element(guide).toBeVisible();
    await expect.element(page.getByText("Upcoming")).toBeVisible();
    const search = page.getByRole("link", {
      name: "Search Google for the series Paper Moon on Netflix",
    });
    expect(search.all()).toHaveLength(1);
    await expect.element(search).toBeVisible();
    const caption = search.element().textContent.replace("↗", "").trim();
    expect(caption).toContain("series");
    expect(search.element().getAttribute("aria-label")).toContain(caption);
    expect(new URL(search.element().getAttribute("href") ?? "").searchParams.get("q")).toBe(
      'site:netflix.com "Paper Moon"',
    );
  },
);

it("keeps the first aired gap searchable when a saved provider only offers rentals", async () => {
  const show = series("Paper Moon", {
    tmdbId: 2,
    episodes: [
      episode(25, { showId: 2, watched: true }),
      episode(24, { showId: 2 }),
      episode(23, { showId: 2, watched: true }),
      episode(26, { showId: 2, airDate: "2027-01-01" }),
    ],
  });
  const prime = { id: 119, name: "Amazon Prime Video", logo: null };
  const offer = { label: "Rent", services: [prime.name], providers: [prime] };
  const resolveSeries = vi.fn();
  const current = {
    ...market,
    services: [prime.id],
    readTarget: () => Promise.resolve(viewingTarget(show, "2026-12-16")),
    loadSeason: () => Promise.resolve({ US: { link: offers.US.link, offers: [offer] } }),
    resolveSeries,
  };
  const update = render(vi.fn(), current);
  await open.click();
  await expect.element(guide).toBeVisible();
  await expect.element(page.getByText("S01E24")).toBeVisible();
  const search = page.getByRole("link", {
    name: "Search Google for Paper Moon, season 1 episode 24 on Amazon Prime Video",
  });
  expect(search.all()).toHaveLength(1);
  await expect.element(page.getByText("Availability unconfirmed")).toBeVisible();
  expect(new URL(search.element().getAttribute("href") ?? "").searchParams.get("q")).toBe(
    'site:primevideo.com "Paper Moon" "season 1" "episode 24"',
  );
  expect(resolveSeries).not.toHaveBeenCalled();
  expect(page.getByRole("dialog").element().textContent).not.toMatch(/My services|Open series/);
  update({ ...current, services: [] });
  await expect.element(search).not.toBeInTheDocument();
  await expect.element(page.getByText("Rent")).toBeVisible();
});

it("unfolds from the directory button and reverses on an early Escape", async () => {
  render(() => Promise.resolve(offers));
  const button = open.element();
  if (!(button instanceof HTMLButtonElement)) throw Error("Missing directory button");
  button.focus();
  const origin = button.getBoundingClientRect();
  button.click();
  const sheet = page.getByRole("dialog").element();
  const [motion] = sheet.getAnimations();
  if (!motion) throw Error("Expected the listings to unfold");
  motion.pause();
  motion.currentTime = 0;
  const folded = sheet.getBoundingClientRect();
  expect(folded.x + folded.width / 2).toBeCloseTo(origin.x + origin.width / 2, 0);
  expect(folded.y + folded.height / 2).toBeCloseTo(origin.y + origin.height / 2, 0);
  motion.currentTime = 80;
  expect(sheet.getBoundingClientRect().top).toBeGreaterThan(folded.top);
  expectCompactTargets("Close");
  await userEvent.keyboard("{Escape}");
  expect(motion.playbackRate).toBeLessThan(0);
  await expect.element(open).toHaveFocus();
});

it("returns keyboard control to the opener while the reverse fold is still visible", async () => {
  render(() => Promise.resolve(offers));
  await open.click();
  const sheet = page.getByRole("dialog").element();
  if (!(sheet instanceof HTMLDialogElement)) throw Error("Expected a listings dialog");
  const [motion] = sheet.getAnimations();
  if (!motion) throw Error("Expected the listings to unfold");
  await motion.finished;
  sheet.requestClose();
  motion.pause();
  expect(document.activeElement).toBe(open.element());
  expect(sheet.getBoundingClientRect().height).toBeGreaterThan(0);
  motion.finish();
  await expect.element(sheet).not.toBeVisible();
});

it("keeps viewing settings active when another directory opens during a reverse fold", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => {
    root.unmount();
    container.remove();
  };
  const load = () => Promise.resolve(offers);
  function Directories() {
    const [active, setDirectoryOpen] = useDirectoryActivity();
    return (
      <ViewingContext value={{ ...market, loading: !active, setDirectoryOpen }}>
        <WhereToWatch id={2} title="Paper Moon" load={load} />
        <WhereToWatch id={3} title="Sea Glass" load={load} />
        <output>{active ? "Active" : "Idle"}</output>
      </ViewingContext>
    );
  }
  flushSync(() => {
    root.render(<Directories />);
  });
  const second = page.getByRole("button", { name: "Where to watch Sea Glass" });
  await open.click();
  await expect.element(guide).toBeVisible();
  const first = page.getByRole("dialog").element();
  if (!(first instanceof HTMLDialogElement)) throw Error("Expected the first directory");
  const [fold] = first.getAnimations();
  if (!fold) throw Error("Expected the first fold");
  await fold.finished;
  first.requestClose();
  fold.pause();
  await second.click();
  const current = page.getByRole("dialog", { name: "Sea Glass" });
  await expect.element(current.getByText("Example TV")).toBeVisible();
  expect(first.textContent).toContain("Example TV");
  fold.finish();
  await expect.poll(() => first.getBoundingClientRect().height).toBe(0);
  await expect.poll(() => first.textContent).not.toContain("Example TV");
  expect(current.element().textContent).toContain("Example TV");
  await userEvent.keyboard("{Escape}");
  await expect.element(second).toHaveFocus();
  await expect.element(page.getByText("Idle")).toBeVisible();
});

it("returns focus when the close fold is interrupted", async () => {
  render(() => Promise.resolve(offers));
  await open.click();
  const sheet = page.getByRole("dialog").element();
  const [motion] = sheet.getAnimations();
  if (!motion) throw Error("Expected the listings to unfold");
  await motion.finished;
  const button = closeButton.element();
  if (!(button instanceof HTMLButtonElement)) throw Error("Missing Close button");
  button.click();
  await motion.ready;
  expect(motion.playbackRate).toBeLessThan(0);
  motion.cancel();
  await expect.element(open).toHaveFocus();
  await open.click();
  await expect.element(closeButton).toHaveFocus();
});

it("keeps the sheet still with reduced motion", async () => {
  const browser = cdp();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    render(() => Promise.resolve(offers));
    await open.click();
    const sheet = page.getByRole("dialog").element();
    expect(sheet.getAnimations()).toHaveLength(0);
    await expect.element(closeButton).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(open).toHaveFocus();
  } finally {
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it.each(["progress", "listings"])(
  "stops lookups and observations during close with pending %s",
  async (pending) => {
    const reads = vi.fn();
    const progress = deferred<null>();
    const listings = deferred<Listings>();
    const load = vi.fn(() => listings.promise);
    const reportDirectory = vi.fn(() => Promise.resolve());
    render(load, {
      ...market,
      reportDirectory,
      readTarget: (_id, _season, _choice, grant) => {
        reads();
        grant?.("opening", 60_000);
        return progress.promise;
      },
    });
    await open.click();
    const sheet = page.getByRole("dialog").element();
    if (pending === "listings") progress.resolve(null);
    const label =
      pending === "listings" ? "Checking streaming services…" : "Checking your progress…";
    await expect.element(page.getByRole("status")).toHaveTextContent(label);
    await Promise.all(sheet.getAnimations().map((motion) => motion.finished));
    await userEvent.keyboard("{Escape}");
    expect(sheet.textContent).toContain(label);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(reads).toHaveBeenCalledOnce();
    progress.resolve(null);
    listings.resolve(offers);
    await expect.element(open).toHaveFocus();
    expect(load).toHaveBeenCalledTimes(pending === "listings" ? 1 : 0);
    expect(reportDirectory).toHaveBeenCalledOnce();
  },
);

it("keeps a reopened sheet active after two rapid Escapes", async () => {
  render(() => Promise.resolve(offers));
  await open.click();
  const sheet = page.getByRole("dialog").element();
  await Promise.all(sheet.getAnimations().map((motion) => motion.finished));
  await userEvent.keyboard("{Escape}{Escape}{Enter}");
  await expect.element(closeButton).toHaveFocus();
  await Promise.all(sheet.getAnimations().map((motion) => motion.finished));
  await expect.element(closeButton).toHaveFocus();
});
