import { deferred } from "../../tests/deferred";
import {
  cancelNextClick,
  expectCompactTargets,
  expectFocusedLink,
  expectNativeClick,
} from "../../tests/compact-target";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { mount, series } from "../show/components/catalog-fixture";
import type { SearchHit, WatchRange } from "../show/types";
import { Shell } from "../../ui/shell";
import { SearchPage } from "./SearchPage";
import "../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
});
const hit: SearchHit = {
  tmdbId: 42,
  name: "Blue Period",
  posterPath: null,
  firstAirDate: "2021-10-02",
  inLibrary: false,
};
const shows = [series("Blue Box", { tmdbId: 18, originalName: "アオのハコ" })];
const find = () => page.getByRole("searchbox", { name: "Search shows and commands" });
const pick = () => page.getByRole("button", { name: /Blue Period/ }).click();

it("searches locally immediately and debounces the catalogue, deduplicating tracked titles", async () => {
  const search = vi.fn(() =>
    Promise.resolve([hit, { ...hit, tmdbId: 18, name: "Blue Box", inLibrary: true }]),
  );
  cleanup = mount(
    <SearchPage
      shows={shows}
      search={search}
      preview={() => Promise.resolve([])}
      add={() => Promise.resolve()}
    />,
  );
  await expect
    .element(page.getByRole("link", { name: "Go to Calendar" }))
    .toHaveAttribute("href", "/calendar");
  // Vitest advances fake time while locator actions like fill are pending.
  // Direct keystrokes leave the debounce clock under this test's control.
  find().element().focus();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await userEvent.keyboard("B");
    await expect
      .element(page.getByRole("link", { name: /Blue Box.*In library/ }))
      .toHaveAttribute("href", "/show/18");
    await vi.advanceTimersByTimeAsync(300);
    expect(search).not.toHaveBeenCalled();
    await userEvent.keyboard("lu");
    await vi.advanceTimersByTimeAsync(249);
    await userEvent.keyboard("e");
    await vi.advanceTimersByTimeAsync(249);
    expect(search).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(search.mock.calls).toEqual([["Blue"]]);
  } finally {
    vi.useRealTimers();
  }
  await expect.element(page.getByRole("button", { name: /Blue Period/ })).toBeVisible();
  expectCompactTargets("Add Blue Period");
  expect(page.getByRole("link", { name: /Blue Box/ }).all()).toHaveLength(1);
  await find().fill("アオ");
  await expect.element(page.getByRole("link", { name: /Blue Box/ })).toBeVisible();
});
it.each(["nothing", "aired", "episode"] satisfies WatchRange["kind"][])(
  "saves the chosen %s watch range",
  async (kind) => {
    const add = vi
      .fn<(id: number, range: WatchRange) => Promise<void>>()
      .mockResolvedValue(undefined);
    cleanup = mount(
      <SearchPage
        shows={[]}
        search={() => Promise.resolve([hit])}
        preview={() =>
          Promise.resolve([
            { seasonNumber: 1, episodeCount: 10 },
            { seasonNumber: 2, episodeCount: 5 },
          ])
        }
        add={add}
      />,
    );
    await find().fill("Blue");
    await pick();
    if (kind === "aired") await page.getByLabelText("Everything aired").click();
    if (kind === "episode") {
      await page.getByLabelText("Through an episode").click();
      await page.getByLabelText("Season", { exact: true }).selectOptions("2");
      await page.getByLabelText("Episode", { exact: true }).selectOptions("5");
    }
    await page.getByRole("button", { name: "Add to library" }).click();
    expect(add).toHaveBeenCalledWith(
      42,
      kind === "episode" ? { kind, seasonNumber: 2, episodeNumber: 5 } : { kind },
    );
  },
);
it("preserves results and selection while the owner recovers from errors", async () => {
  await page.viewport(320, 640);
  const search = vi
    .fn<() => Promise<SearchHit[]>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue([hit]);
  const preview = vi
    .fn<() => Promise<{ seasonNumber: number; episodeCount: number }[]>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue([]);
  const add = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("offline"));
  cleanup = mount(<SearchPage shows={shows} search={search} preview={preview} add={add} />);
  await find().fill("Blue");
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Anime catalog search is unavailable. Retry search");
  await expect.element(page.getByRole("link", { name: /Blue Box/ })).toBeVisible();
  const retry = page.getByRole("button", { name: "Retry search" }).element();
  retry.focus();
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}{Tab}");
  expect(retry).toBe(document.activeElement);
  const range = document.createRange();
  range.selectNodeContents(page.getByRole("alert").element());
  range.setEndBefore(retry);
  const box = retry.getBoundingClientRect();
  const ring = getComputedStyle(retry);
  const gap = parseFloat(ring.outlineWidth) + parseFloat(ring.outlineOffset);
  for (const line of range.getClientRects()) {
    if (line.width > 0)
      expect(Math.max(box.top - line.bottom, box.left - line.right)).toBeGreaterThanOrEqual(gap);
  }
  await page.getByRole("button", { name: "Retry search" }).click();
  await pick();
  await page.getByLabelText("Through an episode").click();
  await page.getByRole("button", { name: "Retry seasons" }).click();
  await expect.element(page.getByText("No numbered episodes available.")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Add to library" })).toBeDisabled();
  await page.getByLabelText("Nothing watched").click();
  await page.getByRole("button", { name: "Add to library" }).click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Couldn’t add this show. Try adding it again.");
  await page.getByRole("button", { name: "Back to results" }).click();
  await expect.element(find()).toHaveValue("Blue");
});

it("announces each pending operation and prevents duplicates until saving completes", async () => {
  const remote = deferred<SearchHit[]>();
  const seasons = deferred<{ seasonNumber: number; episodeCount: number }[]>();
  const saving = deferred<undefined>();
  const add = vi.fn(() => saving.promise);
  const search = vi.fn(() => remote.promise);
  cleanup = mount(
    <SearchPage shows={[]} search={search} preview={() => seasons.promise} add={add} />,
  );
  await expect
    .element(page.getByRole("link", { name: "Go to Discover" }))
    .toHaveAttribute("href", "/discover");
  await find().fill("Blue");
  expect(page.getByRole("status").element().textContent).toBe("Searching TMDB…");
  expect(search).not.toHaveBeenCalled();
  remote.resolve([hit]);
  await pick();
  await page.getByLabelText("Through an episode").click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Loading seasons…");
  await expect.element(page.getByRole("button", { name: "Add to library" })).toBeDisabled();
  seasons.resolve([
    { seasonNumber: 0, episodeCount: 5 },
    { seasonNumber: 1, episodeCount: 3 },
  ]);
  await page.getByRole("button", { name: "Add to library" }).click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Adding to library…");
  const pending = page.getByRole("button", { name: "Adding…" });
  await expect.element(pending).toBeDisabled();
  expect(pending.element().querySelector(".shelf-mark[data-waiting]")).not.toBeNull();
  expect(document.querySelector(".shelf-mark:not([data-waiting])")).toBeNull();
  expect(add.mock.calls).toHaveLength(1);
  saving.resolve(undefined);
});

it("keeps old lookups from replacing a newer search, including an empty result", async () => {
  const late = deferred<SearchHit[]>();
  const search = vi
    .fn<(query: string) => Promise<SearchHit[]>>()
    .mockImplementationOnce(() => late.promise)
    .mockResolvedValue([]);
  cleanup = mount(
    <SearchPage
      shows={[]}
      search={search}
      preview={() => Promise.resolve([])}
      add={() => Promise.resolve()}
    />,
  );
  await find().fill("First");
  await vi.waitFor(() => {
    expect(search).toHaveBeenCalledWith("First");
  });
  await find().fill("Second");
  await expect.element(page.getByRole("status")).toHaveTextContent("No shows found.");
  late.resolve([hit]);
  await late.promise;
  await expect.element(page.getByRole("status")).toHaveTextContent("No shows found.");
  expect(page.getByRole("button", { name: /Blue Period/ }).all()).toHaveLength(0);
});

it.each(["error", "empty", "hits"])(
  "announces a fresh lookup when revisiting a term after %s",
  async (previous) => {
    const fresh = deferred<SearchHit[]>();
    const search = vi.fn(() => fresh.promise);
    if (previous === "error") search.mockRejectedValueOnce(new Error("offline"));
    else search.mockResolvedValueOnce(previous === "hits" ? [hit] : []);
    cleanup = mount(<SearchPage shows={[]} search={search} preview={vi.fn()} add={vi.fn()} />);
    const retry = page.getByRole("button", { name: "Retry search" });
    const add = page.getByRole("button", { name: "Add Blue Period" });
    const status = page.getByRole("status");
    await find().fill("Blue");
    if (previous === "error") await expect.element(retry).toBeVisible();
    else if (previous === "hits") await expect.element(add).toBeVisible();
    else await expect.element(status).toHaveTextContent("No shows found.");

    await find().fill("B");
    await expect.element(status).toHaveTextContent("Type two characters to search TMDB.");
    await find().fill("Blue");
    await vi.waitFor(() => {
      expect(search).toHaveBeenCalledTimes(2);
    });
    expect(retry.all()).toHaveLength(0);
    expect(add.all()).toHaveLength(0);
    expect(status.element().textContent).toBe("Searching TMDB…");
    fresh.resolve([{ ...hit, tmdbId: 63, name: "Blue Spring" }]);
    await expect.element(page.getByRole("button", { name: "Add Blue Spring" })).toBeVisible();
    await expect.element(find()).toHaveFocus();
  },
);

it("returns focus to the input on retry and preserves a failed add for keyboard resubmission", async () => {
  const search = vi
    .fn<() => Promise<SearchHit[]>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue([hit]);
  const add = vi
    .fn<(id: number, range: WatchRange) => Promise<void>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(undefined);
  const preview = vi
    .fn<() => Promise<{ seasonNumber: number; episodeCount: number }[]>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue([{ seasonNumber: 2, episodeCount: 8 }]);
  cleanup = mount(<SearchPage shows={[]} search={search} preview={preview} add={add} />);
  await find().fill("Blue");
  await page.getByRole("button", { name: "Retry search" }).click();
  await expect.element(find(), { timeout: 750 }).toHaveFocus();
  await pick();
  const range = page.getByLabelText("Through an episode");
  await range.click();
  await page.getByRole("button", { name: "Retry seasons" }).click();
  await expect.element(range, { timeout: 750 }).toHaveFocus();
  const episode = page.getByLabelText("Episode", { exact: true });
  await episode.selectOptions("5");
  const confirm = page.getByRole("button", { name: "Add to library" });
  confirm.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Couldn’t add this show. Try adding it again.");
  await expect.element(confirm, { timeout: 750 }).toHaveFocus();
  await expect.element(episode).toHaveValue("5");
  await userEvent.keyboard("{Enter}");
  expect(add.mock.calls).toEqual([
    [42, { kind: "episode", seasonNumber: 2, episodeNumber: 5 }],
    [42, { kind: "episode", seasonNumber: 2, episodeNumber: 5 }],
  ]);
});

it("keeps destination order and shortcut hints consistent when filtering commands", async () => {
  cleanup = mount(
    <SearchPage
      shows={[]}
      search={vi.fn().mockResolvedValue([])}
      preview={vi.fn()}
      add={vi.fn()}
    />,
  );
  const links = () => page.getByRole("link", { name: /^Go to/ }).elements();
  const command = page.getByRole("link", { name: /^Go to/ }).first();
  await userEvent.hover(command);
  expect(getComputedStyle(command.element()).boxShadow).not.toBe("none");
  expect(links().map((link) => link.getAttribute("href"))).toEqual([
    "/",
    "/library",
    "/discover",
    "/calendar",
  ]);
  await find().fill("disc");
  expect(links()).toHaveLength(1);
  expect(links()[0]?.textContent).toContain("G D");
  await userEvent.keyboard("{Tab}");
  await expect
    .element(page.getByRole("link", { name: "Go to Discover", exact: true }))
    .toHaveFocus();
});

it("opens an untracked story from its title, keeping quick Add and the original query", async () => {
  const add = vi.fn();
  cleanup = mount(
    <SearchPage
      shows={[]}
      search={() => Promise.resolve([hit])}
      preview={() => Promise.resolve([])}
      add={add}
    />,
  );
  await find().fill("Blue");
  const link = page.getByRole("link", { name: /Blue Period/ });
  const original = location.hash;
  cancelNextClick();
  await link.click();
  expect(location.hash).toBe(original);
  await link.click();
  await expect.element(page.getByRole("dialog", { name: "Blue Period" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(link).toHaveFocus();
  await expect.element(find()).toHaveValue("Blue");
  expect(add).not.toHaveBeenCalled();
  await pick();
  await expect.element(page.getByLabelText("Nothing watched")).toBeChecked();
});

it("offers Add from a new tab without requiring a previous search", async () => {
  const previous = location.href;
  history.replaceState(null, "", "#anime-42");
  try {
    const add = vi.fn();
    cleanup = mount(
      <SearchPage
        shows={[]}
        search={vi.fn()}
        preview={() => Promise.resolve([])}
        add={add}
        read={() =>
          Promise.resolve({
            title: hit.name,
            original: hit.name,
            overview: "Series description",
            status: "Returning",
            genres: [],
            poster: null,
            backdrop: null,
            year: "2021",
            seasons: 1,
            episodes: 12,
            inLibrary: false,
          })
        }
      />,
    );
    await expect.element(page.getByRole("dialog", { name: "Blue Period" })).toBeVisible();
    const button = page.getByRole("button", { name: "Add to library" });
    await expect.element(button, { timeout: 800 }).toBeVisible();
    await button.click();
    await expect.element(page.getByLabelText("Nothing watched")).toBeChecked();
    await button.click();
    expect(add).toHaveBeenCalledWith(42, { kind: "nothing" });
  } finally {
    history.replaceState(null, "", previous);
  }
});

it.each([320, 390, 1440])(
  "keeps the query and a focused result reachable deep in the index at %ipx",
  async (width) => {
    await page.viewport(width, 640);
    cleanup = mount(
      <SearchPage
        shows={Array.from({ length: 32 }, (_, i) =>
          series("Sky volume " + String(i), { tmdbId: 100 + i }),
        )}
        search={() => Promise.resolve([])}
        preview={() => Promise.resolve([])}
        add={() => Promise.resolve()}
      />,
    );
    await find().fill("Sky");
    const results = page.getByRole("link", { name: /Sky volume/ }).elements();
    const deep = results.at(-1);
    if (!deep) throw Error("Missing results");
    deep.scrollIntoView({ block: "start" });
    const box = find().element().getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(0);
    const target = results[3];
    if (!target) throw Error("Missing target");
    target.focus();
    expect(target.getBoundingClientRect().top).toBeGreaterThanOrEqual(box.bottom);
    await find().fill("other");
    expect(page.getByRole("link", { name: /Sky volume/ }).elements()).toHaveLength(0);
  },
);

it.each([
  [360, 800],
  [800, 360],
])(
  "tabs between tracked and untracked results at %i × %i with double text",
  async (width, height) => {
    await page.viewport(width, height);
    const add = vi.fn();
    cleanup = mount(
      <Shell path="/search" date="2026-12-14">
        <SearchPage
          shows={shows}
          search={() => Promise.resolve([hit])}
          add={add}
          preview={vi.fn()}
        />
      </Shell>,
    );
    const previous = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "200%";
    try {
      await find().fill("Blue");
      const tracked = page.getByRole("link", { name: /Blue Box.*In library/ });
      const preview = page.getByRole("link", { name: /Blue Period/ });
      await expect.element(preview).toHaveAttribute("href", "#anime-42");
      await document.fonts.ready;
      const dock = page.getByRole("complementary").element().getBoundingClientRect().top;
      await userEvent.tab();
      const trackedBox = expectFocusedLink(tracked.element(), "/show/18");
      expect(trackedBox.bottom).toBeLessThanOrEqual(dock);
      await expectNativeClick(tracked.element(), "Enter");
      await userEvent.tab();
      const previewBox = expectFocusedLink(preview.element(), "#anime-42");
      expect(previewBox.bottom).toBeLessThanOrEqual(dock);
      await expectNativeClick(preview.element(), "modified click");
      expect(page.getByRole("dialog").all()).toHaveLength(0);
      await userEvent.keyboard("{Enter}");
      await expect.element(page.getByRole("dialog", { name: "Blue Period" })).toBeVisible();
      await userEvent.keyboard("{Escape}");
      await expect.element(preview).toHaveFocus();
      await expect.element(find()).toHaveValue("Blue");
      expect(add).not.toHaveBeenCalled();
    } finally {
      document.documentElement.style.fontSize = previous;
    }
  },
);

it("distinguishes remakes from local and remote hits through confirmation and Back", async () => {
  const add = vi.fn(() => Promise.resolve());
  const old = { ...hit, tmdbId: 12, firstAirDate: "1984-04-11" };
  cleanup = mount(
    <SearchPage
      shows={[series(hit.name, { tmdbId: 8, firstAirDate: "2000-04-11" })]}
      search={() => Promise.resolve([hit, old])}
      preview={() => Promise.resolve([])}
      add={add}
    />,
  );
  await find().fill("Blue");
  const earlier = page.getByRole("button", { name: "Add Blue Period (1984)", exact: true });
  await expect.element(earlier, { timeout: 1200 }).toBeVisible();
  await earlier.click();
  await expect.element(page.getByRole("heading", { name: "Blue Period (1984)" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(earlier).toHaveFocus();
  await page.getByRole("button", { name: "Add Blue Period (2021)" }).click();
  await expect.element(page.getByRole("heading", { name: "Blue Period (2021)" })).toHaveFocus();
  await page.getByRole("button", { name: "Add to library" }).click();
  expect(add).toHaveBeenCalledExactlyOnceWith(42, { kind: "nothing" });
});

it("uses the correct Add ID when a literal title matches a remake year", async () => {
  const add = vi.fn(() => Promise.resolve());
  const literal = { ...hit, tmdbId: 12, name: "Blue Period (2021)", firstAirDate: "2025-05-10" };
  cleanup = mount(
    <SearchPage
      shows={[series(hit.name, { firstAirDate: "2000-03-01" })]}
      search={() => Promise.resolve([literal, hit])}
      preview={() => Promise.resolve([])}
      add={add}
    />,
  );
  await find().fill("Blue");
  const old = page.getByRole("button", { name: "Add Blue Period (2021-10-02)", exact: true });
  await expect.element(old, { timeout: 1600 }).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Add Blue Period (2021)", exact: true }))
    .toBeVisible();
  await old.click();
  await expect
    .element(page.getByRole("heading", { name: "Blue Period (2021-10-02)" }))
    .toHaveFocus();
  await page.getByRole("button", { name: "Add to library" }).click();
  expect(add).toHaveBeenCalledExactlyOnceWith(42, { kind: "nothing" });
});

it("keeps library matches and commands usable without a configured remote catalog", async () => {
  const search = vi.fn(() => Promise.resolve([]));
  cleanup = mount(
    <SearchPage
      shows={shows}
      search={search}
      catalogConfigured={false}
      preview={vi.fn()}
      add={vi.fn()}
    />,
  );
  await expect.element(page.getByText(/searching your library and commands/i)).toBeVisible();
  await find().fill("B");
  expect(page.getByText(/type two characters/i).all()).toHaveLength(0);
  await find().fill("Blue");
  await expect.element(page.getByRole("link", { name: /Blue Box.*In library/ })).toBeVisible();
  await find().fill("Rooftop");
  await expect.element(page.getByText("No matches in your library.")).toBeVisible();
  await find().fill("lib");
  await expect.element(page.getByRole("link", { name: "Go to Library" })).toBeVisible();
  await new Promise((resolve) => setTimeout(resolve, 350));
  expect(search).not.toHaveBeenCalled();
  expect(page.getByRole("button", { name: "Retry search" }).all()).toHaveLength(0);
});

it.each([
  [360, 100],
  [360, 200],
  [1280, 100],
])(
  "checks first-season ratings only in an open story and keeps keyboard Add stable at %i px and %i percent",
  async (width, scale) => {
    await page.viewport(width, 800);
    const root = document.documentElement;
    const original = root.style.fontSize;
    root.style.fontSize = String(scale) + "%";
    const untracked = { ...hit, name: "Blue Lantern Station" };
    const stamp = { rating: { id: 27, mean: 8.35, votes: 1234567 }, score: 79, nudity: true };
    const result = deferred<typeof stamp>();
    const readEdition = vi.fn(() => result.promise);
    cleanup = mount(
      <SearchPage
        shows={[]}
        search={() => Promise.resolve([untracked])}
        preview={() => Promise.resolve([])}
        add={vi.fn()}
        readEdition={readEdition}
      />,
    );
    const originalURL = location.href;
    try {
      await find().fill("Blue");
      const link = page.getByRole("link", { name: /Blue Lantern Station/ });
      await expect.element(link).toBeVisible();
      expect(readEdition).not.toHaveBeenCalled();
      link.element().focus();
      await userEvent.keyboard("{Enter}");
      const modal = page.getByRole("dialog", { name: untracked.name });
      await expect.element(modal).toBeVisible();
      expect(readEdition).toHaveBeenCalledExactlyOnceWith(untracked.tmdbId, 1);
      const add = modal.getByRole("button", { name: "Add to library" });
      await document.fonts.ready;
      await userEvent.tab();
      await expect.element(add).toHaveFocus();
      const rect = add.element().getBoundingClientRect();
      result.resolve(stamp);
      await expect.element(modal.getByRole("link", { name: /8\.35.*MyAnimeList/ })).toBeVisible();
      await expect.element(modal.getByText("First release")).toBeVisible();
      await expect.element(modal.getByText("1,234,567 votes")).toBeVisible();
      await expect.element(modal.getByRole("note")).toBeVisible();
      expect(add.element()).toHaveFocus();
      expect(add.element().getBoundingClientRect().top).toBeCloseTo(rect.top);
      expect(modal.element().scrollWidth).toBeLessThanOrEqual(modal.element().clientWidth);
      await userEvent.keyboard("{Escape}");
      await expect.element(link).toHaveFocus();
    } finally {
      root.style.fontSize = original;
      history.replaceState(null, "", originalURL);
    }
  },
);
