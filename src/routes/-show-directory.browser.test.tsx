import { readShowEdition } from "../features/show/show-edition-command";
import { deferred } from "../tests/deferred";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ViewingContext } from "../features/settings/viewing";
import { episode, series } from "../features/show/components/catalog-fixture";
import { market } from "../features/streaming/viewing-fixture";
import { viewingTarget } from "../features/streaming/viewing-target";
import { Route } from "./show.$tmdbId";
import "../ui/tokens.css";

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useRouter: vi.fn(),
}));
vi.mock("../features/show/commands", () => ({
  loadShow: vi.fn(),
  readShowTrailer: vi.fn(),
  updateShow: vi.fn(),
  saveFinishVote: vi.fn(),
}));
vi.mock("../features/show/show-edition-command", () => ({ readShowEdition: vi.fn() }));
vi.mock("../features/show/undo-tab", () => ({ undoHeaders: vi.fn() }));
vi.mock("../features/streaming/commands", () => ({ whereToWatch: vi.fn() }));

const findEpisode = vi.hoisted(() =>
  vi
    .fn<typeof import("../features/shortcuts/commands").findEpisode>()
    .mockResolvedValue({ kind: "search", links: [] }),
);
vi.mock("../features/shortcuts/commands", () => ({ findEpisode }));

const sheet = page.getByRole("dialog");
const search = sheet.getByRole("link", { name: /Search Google/ });
const title = "River Station";
const first = episode(1, { name: "Arrival" });
const second = episode(2, { seasonNumber: 2, episodeNumber: 1, name: "Departure" });
const seasonButton = page.getByRole("button", { name: /Where to watch .*Season 1/ });
const showButton = page.getByRole("button", { name: "Where to watch " + title, exact: true });
let cleanup: () => void;
afterEach(() => {
  cleanup();
  vi.mocked(readShowEdition).mockReset();
  findEpisode.mockClear();
});

function visit(catalogConfigured = true, shortcutRevision = 1, editionEnabled = false) {
  const Show = Route.options.component;
  if (!Show) throw Error("Missing Show route");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const loader = vi.spyOn(Route, "useLoaderData");
  cleanup = () => {
    root.unmount();
    loader.mockRestore();
    host.remove();
  };
  let show = series(title, { episodes: [first, second] });
  const readTarget = vi.fn((_id: number, season?: number, choice?: { id: number }) =>
    Promise.resolve(viewingTarget(show, "2026-12-15", season, choice?.id)),
  );
  const loadSeason = vi.fn(() =>
    Promise.resolve({
      US: {
        link: "https://www.themoviedb.org/tv/7/watch?locale=US",
        offers: [
          {
            label: "Subscription",
            services: ["Netflix"],
            providers: [{ id: 8, name: "Netflix", logo: null }],
          },
        ],
      },
    }),
  );
  const refresh = (next = show) => {
    show = next;
    loader.mockReturnValue({
      show,
      catalogConfigured,
      editionEnabled,
      ...(!catalogConfigured ? { hasShortcuts: true, shortcutRevision: 2 } : {}),
      vote: { choice: null, revision: 0 },
      guideRevision: "guide",
      editRevision: "unchanged",
    });
    flushSync(() => {
      root.render(
        <ViewingContext
          value={{
            ...market,
            readTarget,
            loadSeason,
            hasShortcuts: false,
            shortcutRevision,
            shortcuts: catalogConfigured
              ? []
              : [
                  {
                    name: "Moon",
                    id: "11111111-2222-4333-8444-555555555555",
                    origin: "https://moon.example",
                    mode: "episode",
                  },
                ],
          }}
        >
          <Show />
        </ViewingContext>,
      );
    });
  };
  refresh();
  return { refresh, readTarget, loadSeason };
}

it.each(["series title", "season episode"])(
  "rechecks a corrected %s before allowing provider search",
  async (field) => {
    const { refresh, readTarget } = visit();
    const seriesChanged = field === "series title";
    await (seriesChanged ? showButton : seasonButton).click();
    await expect.element(search).toBeVisible();
    search.element().focus();
    refresh(series(title, { episodes: [first, { ...second, name: "New on another season" }] }));
    await new Promise(requestAnimationFrame);
    expect(readTarget).toHaveBeenCalledOnce();
    await expect.element(search).toHaveFocus();

    const name = seriesChanged ? "Summer Station" : title;
    const episodeName = seriesChanged ? first.name : "Return";
    refresh(series(name, { episodes: [{ ...first, name: episodeName }, second] }));
    const confirm = sheet.getByRole("button", { name: "Refresh episode" });
    await expect.element(confirm).toBeVisible();
    expect(search.elements()).toHaveLength(0);
    await confirm.click();
    await expect.element(sheet.getByText(episodeName, { exact: true })).toBeVisible();
    await expect.element(search).toBeVisible();
    const query = new URL(search.element().getAttribute("href") ?? "").searchParams.get("q");
    expect(query).toContain('"' + name + '"');
    await userEvent.keyboard("{Escape}");
    await expect.element(sheet).not.toBeInTheDocument();
    const opener = seriesChanged
      ? page.getByRole("button", { name: "Where to watch " + name, exact: true })
      : seasonButton;
    await expect.element(opener).toHaveFocus();
  },
);

it("closes a withdrawn season instead of opening another season's destinations", async () => {
  const { refresh, readTarget } = visit();
  await seasonButton.click();
  await expect.element(search).toBeVisible();
  search.element().focus();
  refresh(series(title, { episodes: [second] }));
  await expect.element(sheet).not.toBeInTheDocument();
  await expect.element(page.getByRole("heading", { name: "Episode guide" })).toHaveFocus();
  expect(readTarget).toHaveBeenCalledOnce();
  await page.getByRole("button", { name: /Where to watch .*Season 2/ }).click();
  await expect.element(sheet.getByText("Departure", { exact: true })).toBeVisible();
  await expect.element(search).toHaveAccessibleName(/season 2 episode 1/i);
});

const picker = sheet.getByRole("combobox", { name: "Episode" });
const past = episode(3, { name: "Farewell", watched: true });
const guide = series(title, {
  episodes: [
    first,
    past,
    second,
    episode(4, { airDate: "2099-01-01" }),
    episode(5, { airDate: null }),
  ],
});

it("chooses an aired rewatch in this season and resets to its gap on reopening", async () => {
  const { refresh } = visit();
  refresh(guide);
  await seasonButton.click();
  await expect.element(search).toHaveAccessibleName(/season 1 episode 1/i);
  await expect.element(picker).toBeVisible();
  expect(
    picker
      .getByRole("option")
      .elements()
      .map((o) => o.textContent),
  ).toEqual(["Automatic", "01", "03"]);
  await picker.selectOptions("3");
  await expect.element(sheet.getByText("Farewell", { exact: true })).toBeVisible();
  await expect.element(sheet.getByText("Next unwatched")).not.toBeInTheDocument();
  await expect.element(search).toHaveAccessibleName(/season 1 episode 3/i);
  expect(new URL(search.element().getAttribute("href") ?? "").searchParams.get("q")).toContain(
    '"episode 3"',
  );
  await userEvent.keyboard("{Escape}");
  await expect.element(seasonButton).toHaveFocus();
  await seasonButton.click();
  await expect.element(search).toHaveAccessibleName(/season 1 episode 1/i);
  await expect.element(sheet.getByText("Next unwatched")).toBeVisible();
});

it("holds a chosen episode across corrections and never transfers a press to a replacement", async () => {
  const { refresh } = visit();
  refresh(guide);
  await seasonButton.click();
  await expect.element(picker).toBeVisible();
  await picker.selectOptions("3");
  await expect.element(search).toHaveAccessibleName(/season 1 episode 3/i);
  refresh(series(title, { episodes: [first, { ...past, name: "Onward" }, second] }));
  await expect.element(sheet.getByRole("button", { name: "Refresh episode" })).toBeVisible();
  expect(sheet.element().textContent).toMatch(/S01E03.*Onward/);
  await expect.element(sheet.getByText("Farewell", { exact: true })).toBeVisible();
  await expect.element(search).not.toBeInTheDocument();
  await sheet.getByRole("button", { name: "Refresh episode" }).click();
  await expect.element(sheet.getByText("Onward")).toBeVisible();
  search.element().focus();
  refresh(series(title, { episodes: [first, { ...past, tmdbId: 33 }, second] }));
  await expect
    .element(sheet.getByRole("alert"))
    .toHaveTextContent("This episode is no longer available. Choose another episode.");
  await expect.element(search).not.toBeInTheDocument();
  await expect
    .element(picker.getByRole("option", { name: "Unavailable", selected: true }))
    .toBeDisabled();
  await expect.element(sheet.getByRole("button", { name: "Close" })).toHaveFocus();
  await picker.selectOptions("");
  await expect.element(search).toHaveAccessibleName(/season 1 episode 1/i);
});

it("discards a late episode check and withholds links for a withdrawn server target", async () => {
  const { refresh, readTarget } = visit();
  refresh(guide);
  await seasonButton.click();
  await expect.element(search).toBeVisible();
  const held = deferred<ReturnType<typeof viewingTarget>>();
  readTarget.mockReturnValueOnce(held.promise);
  await picker.selectOptions("3");
  await expect.element(search).not.toBeInTheDocument();
  await picker.selectOptions("");
  await expect.element(search).toHaveAccessibleName(/season 1 episode 1/i);
  held.resolve(viewingTarget(guide, "2026-12-15", 1, 3));
  await new Promise(requestAnimationFrame);
  await expect.element(search).toHaveAccessibleName(/season 1 episode 1/i);
  readTarget.mockResolvedValueOnce(null);
  await picker.selectOptions("3");
  await expect
    .element(sheet.getByRole("alert"))
    .toHaveTextContent("This episode is no longer available. Choose another episode.");
  await expect.element(search).not.toBeInTheDocument();
  await expect.element(sheet.getByRole("link")).not.toBeInTheDocument();
});

it("keeps the automatic bookmark until refresh when the final aired option disappears", async () => {
  const { refresh } = visit();
  await seasonButton.click();
  await expect.element(search).toBeVisible();
  refresh(series(title, { episodes: [{ ...first, airDate: null }, second] }));
  await expect.element(sheet.getByRole("button", { name: "Refresh episode" })).toBeVisible();
  await expect.element(sheet.getByText("Arrival", { exact: true })).toBeVisible();
  await expect.element(search).not.toBeInTheDocument();
});

it("keeps a failed explicit check separate from listings and retries only that choice", async () => {
  const { refresh, readTarget, loadSeason } = visit();
  refresh(guide);
  await seasonButton.click();
  await expect.element(search).toBeVisible();
  readTarget.mockRejectedValueOnce(Error("unavailable"));
  await picker.selectOptions("3");
  await expect.element(sheet.getByRole("alert")).toBeVisible();
  expect(loadSeason).toHaveBeenCalledOnce();
  expect(sheet.getByRole("link").elements()).toHaveLength(0);
  await sheet.getByRole("button", { name: "Retry progress" }).click();
  await expect.element(search).toHaveAccessibleName(/season 1 episode 3/i);
});

it.each(["series", "season"])(
  "keeps the %s guide but withdraws only a disputed episode search",
  async (scope) => {
    const { refresh, readTarget } = visit();
    await (scope === "series" ? showButton : seasonButton).click();
    await expect.element(search).toBeVisible();
    search.element().focus();
    const other = episode(10, { episodeNumber: 1, watched: true });
    refresh(series(title, { episodes: [first, other, second] }));
    await expect.poll(() => readTarget.mock.calls.length).toBe(2);
    await expect.poll(() => search.elements().length).toBe(0);
    await expect.element(sheet.getByRole("link", { name: "Open TMDB guide" })).toBeVisible();
    await expect.element(sheet.getByText("Arrival", { exact: true })).toBeVisible();
    await expect.element(sheet.getByText("S01E01")).toBeVisible();
    expect(search.elements()).toHaveLength(0);
    await expect.element(sheet.getByRole("button", { name: "Close" })).toHaveFocus();
    refresh(series(title, { episodes: [first, second] }));
    await expect.element(search).toHaveAccessibleName(/season 1 episode 1/i);
  },
);

it("keeps a selected episode actionable when only progress in another season changes", async () => {
  const { refresh, readTarget } = visit();
  const watched = { ...first, watched: true };
  await seasonButton.click();
  refresh(series(title, { episodes: [watched, second] }));
  await picker.selectOptions("1");
  await expect.element(sheet.getByText("Selected episode")).toBeVisible();
  await expect.element(search).toBeVisible();
  search.element().focus();
  const complete = series(title, {
    status: "completed",
    episodes: [watched, { ...second, watched: true }],
  });
  const next = deferred<ReturnType<typeof viewingTarget>>();
  readTarget.mockReturnValueOnce(next.promise);
  refresh(complete);
  await new Promise(requestAnimationFrame);
  expect(document.activeElement).toBe(search.query());
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(sheet.getByText(/Checking your progress/)).toBeVisible();
  next.resolve(viewingTarget(complete, "2026-12-15", 1, 1));
  await expect.element(search).toHaveAccessibleName(/season 1 episode 1/i);
  await expect
    .element(sheet.getByRole("button", { name: "Refresh episode" }))
    .not.toBeInTheDocument();
});

it("updates a corrected air date without replacing the selected rewatch", async () => {
  const { refresh } = visit();
  const season = [{ ...first, watched: true }, episode(3)];
  const future = episode(4, { airDate: "2027-01-21" });
  refresh(series(title, { episodes: [...season, future] }));
  await seasonButton.click();
  await picker.selectOptions("1");
  await expect.element(sheet.getByText("Selected episode")).toBeVisible();
  await expect.element(sheet.getByText("Next air date · 2027-01-21")).toBeVisible();
  await expect.element(search).toHaveAccessibleName(/season 1 episode 1/i);
  const href = search.element().getAttribute("href");

  refresh(series(title, { episodes: [...season, { ...future, airDate: "2027-01-30" }] }));
  await expect.element(sheet.getByText("Next air date · 2027-01-30")).toBeVisible();
  await expect.element(picker).toHaveValue("1");
  await expect.element(search).toHaveAccessibleName(/season 1 episode 1/i);
  expect(search.element().getAttribute("href")).toBe(href);
  await expect
    .element(sheet.getByRole("button", { name: "Refresh episode" }))
    .not.toBeInTheDocument();
});

it("keeps shortcuts in Show and its seasons without querying an unconfigured catalog", async () => {
  const { loadSeason, refresh } = visit(false);
  refresh(guide);
  await expect.element(showButton).toBeVisible();
  await seasonButton.click();
  await expect.element(search).toHaveAccessibleName("Search Google for S01E01 on Moon");
  await picker.selectOptions("3");
  await expect.element(search).toHaveAccessibleName("Search Google for S01E03 on Moon");
  expect(sheet.getByRole("link").elements()).toHaveLength(1);
  expect(findEpisode.mock.calls.map(([, target]) => target.episode)).toEqual([1, 3]);
  expect(new URL(search.element().getAttribute("href") ?? "").searchParams.get("q")).toContain(
    '"season 1" "episode 3"',
  );
  expect(loadSeason).not.toHaveBeenCalled();
});

it("honors a newer removal in Settings when Show came from an older route snapshot", () => {
  visit(false, 3);
  expect(showButton.query()).toBeNull();
  expect(seasonButton.query()).toBeNull();
});

it.each([true, false])(
  "checks season metadata independently from regional listings when Discover is %s",
  async (enabled) => {
    vi.mocked(readShowEdition).mockResolvedValue({ rating: null, score: 88, nudity: true });
    visit(false, 1, enabled);
    if (enabled) {
      await expect.element(page.getByText("88% on AniList")).toBeVisible();
      expect(readShowEdition).toHaveBeenCalledExactlyOnceWith(first.showId, 1);
    } else {
      expect(readShowEdition).not.toHaveBeenCalled();
    }
  },
);
