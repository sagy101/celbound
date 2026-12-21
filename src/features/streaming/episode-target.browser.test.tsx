import { deferred } from "../../tests/deferred";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { ViewingContext } from "../settings/viewing";
import { WhereToWatch } from "./WhereToWatch";
import type { Listings } from "./listings";
import { market } from "./viewing-fixture";
import type { ViewingTarget } from "./viewing-target";

const title = "Paper Moon";
const first: ViewingTarget = {
  title,
  addedAt: "2026-01-01T00:00:00.000Z",
  episode: { id: 17, season: 1, episode: 7, name: "The ferry" },
  upcoming: null,
  completed: false,
};
const second: ViewingTarget = {
  ...first,
  episode: { id: 21, season: 2, episode: 1, name: "Across the bay" },
};
const open = page.getByRole("button", { name: /Where to watch Paper Moon/ });
const sheet = page.getByRole("dialog");
const refresh = page.getByRole("button", { name: "Refresh episode" });

function offers(service: string): Listings {
  return {
    US: {
      link: "https://www.themoviedb.org/tv/2/watch?locale=US",
      offers: [{ label: "Free", services: [service] }],
    },
  };
}

let cleanup: () => void;
afterEach(() => {
  cleanup();
});

function render({ seriesOnly = false } = {}) {
  const readTarget = vi.fn<(id: number, season?: number) => Promise<ViewingTarget | null>>();
  const loadSeason = vi.fn(({ season }: { id: number; season: number }) =>
    Promise.resolve(offers("Station " + String(season))),
  );
  const load = vi.fn(() => Promise.resolve(offers("Series TV")));
  const viewing = { ...market, readTarget, ...(seriesOnly ? {} : { loadSeason }) };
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
        <WhereToWatch id={2} title={title} load={load} />
      </ViewingContext.Provider>,
    );
  });
  return { readTarget, loadSeason, load };
}

it("keeps the named episode until refresh and reopens on the latest confirmed progress", async () => {
  const { readTarget, loadSeason, load } = render();
  readTarget.mockResolvedValue(first);
  expect(readTarget).not.toHaveBeenCalled();
  await open.click();
  await expect.element(sheet.getByText(/Next unwatched/)).toBeVisible();
  await expect.element(sheet.getByText(/S01E07/)).toBeVisible();
  await expect.element(sheet.getByText(/The ferry/)).toBeVisible();
  await expect.element(sheet.getByText(/Station 1/)).toBeVisible();
  expect(loadSeason).toHaveBeenCalledExactlyOnceWith({ id: 2, season: 1 });
  expect(load).not.toHaveBeenCalled();

  readTarget.mockResolvedValue(second);
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(refresh).toBeVisible();
  await expect.element(sheet.getByText(/S01E07/)).toBeVisible();
  await expect.element(sheet.getByText(/The ferry/)).toBeVisible();
  expect(loadSeason).toHaveBeenCalledOnce();
  await refresh.click();
  await expect.element(sheet.getByText(/S02E01/)).toBeVisible();
  await expect.element(sheet.getByText(/Across the bay/)).toBeVisible();
  await expect.element(sheet.getByText(/Station 2/)).toBeVisible();
  await expect.element(sheet.getByText(/The ferry/)).not.toBeInTheDocument();
  expect(loadSeason).toHaveBeenLastCalledWith({ id: 2, season: 2 });
  await expect.element(refresh).not.toBeInTheDocument();

  await userEvent.keyboard("{Escape}");
  await expect.element(open).toHaveFocus();
  readTarget.mockResolvedValue(first);
  await open.click();
  await expect.element(sheet.getByText(/S01E07/)).toBeVisible();
  await expect.element(sheet.getByText(/Station 1/)).toBeVisible();
  await expect.element(sheet.getByText(/Across the bay/)).not.toBeInTheDocument();
  expect(load).not.toHaveBeenCalled();
});

it("starts a fresh episode when reopening during the reverse fold", async () => {
  const { readTarget } = render();
  const latest = deferred<ViewingTarget>();
  readTarget.mockResolvedValueOnce(first).mockReturnValue(latest.promise);
  await open.click();
  await expect.element(sheet.getByText(/Station 1/)).toBeVisible();
  const directory = sheet.element();
  if (!(directory instanceof HTMLDialogElement)) throw Error("Expected the directory");
  const [fold] = directory.getAnimations();
  if (!fold) throw Error("Expected the directory fold");
  await fold.finished;
  directory.requestClose();
  fold.pause();
  expect(directory.textContent).toContain("The ferry");
  await open.click();
  expect(sheet.element().textContent).not.toContain("The ferry");
  latest.resolve(second);
  await expect.element(sheet.getByText(/Across the bay/)).toBeVisible();
  await expect.element(sheet.getByText(/Station 2/)).toBeVisible();
  await expect.element(refresh).not.toBeInTheDocument();
});

it("keeps the episode bookmark but offers only series listings without a season lookup", async () => {
  const { readTarget, load } = render({ seriesOnly: true });
  readTarget.mockResolvedValue(second);
  const netflix = { id: 8, name: "Netflix", logo: null };
  load.mockResolvedValue({
    US: {
      link: "https://www.themoviedb.org/tv/2/watch?locale=US",
      offers: [{ label: "Subscription", services: ["Netflix"], providers: [netflix] }],
    },
  });
  await open.click();
  await expect.element(sheet.getByText("S02E01")).toBeVisible();
  await expect.element(sheet.getByText("Across the bay")).toBeVisible();
  await expect.element(sheet.getByText("Netflix")).toBeVisible();
  expect.soft(sheet.getByRole("link", { name: /Search Google/ }).all()).toHaveLength(0);
  await expect
    .element(sheet.getByText("Series listings by JustWatch", { exact: true }))
    .toBeVisible();
});

it("keeps series listings for an untracked preview without inventing progress", async () => {
  const { readTarget, loadSeason, load } = render();
  readTarget.mockResolvedValue(null);
  await open.click();
  await expect.element(sheet.getByText(/Series TV/)).toBeVisible();
  expect(readTarget).toHaveBeenCalled();
  expect(load).toHaveBeenCalledExactlyOnceWith(2);
  expect(loadSeason).not.toHaveBeenCalled();
  await expect.element(sheet.getByText(/Next unwatched/)).not.toBeInTheDocument();
  await expect.element(sheet.getByText(/S\d+E\d+/)).not.toBeInTheDocument();
});

it("retries a failed progress read in place and uses the recovered episode's season", async () => {
  const { readTarget, loadSeason } = render();
  readTarget.mockRejectedValueOnce(Error("Offline")).mockResolvedValue(second);
  await open.click();
  const retry = page.getByRole("button", { name: "Retry progress" });
  await expect.element(retry).toBeVisible();
  expect(loadSeason).not.toHaveBeenCalled();
  await expect.element(sheet.getByText(/Next unwatched/)).not.toBeInTheDocument();
  await retry.click();
  await expect.element(sheet.getByText(/S02E01/)).toBeVisible();
  await expect.element(sheet.getByText(/Across the bay/)).toBeVisible();
  await expect.element(sheet.getByText(/Station 2/)).toBeVisible();
  await expect.element(retry).not.toBeInTheDocument();
  expect(loadSeason).toHaveBeenCalledExactlyOnceWith({ id: 2, season: 2 });
});

it("returns focus to Close when a progress recheck hides a focused destination", async () => {
  const { readTarget } = render();
  readTarget.mockResolvedValueOnce(first);
  await open.click();
  const guide = sheet.getByRole("link", { name: "Open TMDB guide" });
  const close = sheet.getByRole("button", { name: "Close" });
  await expect.element(guide).toBeVisible();
  await userEvent.tab();
  await expect.element(guide).toHaveFocus();
  const pending = deferred<ViewingTarget>();
  readTarget.mockReturnValueOnce(pending.promise);
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(sheet.getByText(/Checking your progress/)).toBeVisible();
  expect(guide.all()).toHaveLength(0);
  expect(document.activeElement).toBe(close.element());
  pending.resolve(second);
  await expect.element(refresh).toBeVisible();
  await userEvent.tab();
  await expect.element(refresh).toHaveFocus();
  readTarget.mockResolvedValue(first);
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(guide).toBeVisible();
  await expect.element(close).toHaveFocus();
});

it("keeps Close focused and preserves season data when resuming the same episode", async () => {
  const { readTarget, loadSeason } = render();
  readTarget.mockResolvedValue(first);
  await open.click();
  const close = sheet.getByRole("button", { name: "Close" });
  await expect.element(sheet.getByText("Station 1")).toBeVisible();
  expect(sheet.getByRole("button").all()).toHaveLength(1);
  const opener = close.element();
  opener.focus();
  const pending = deferred<ViewingTarget>();
  readTarget.mockReturnValueOnce(pending.promise);
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.poll(() => readTarget.mock.calls.length).toBe(2);
  await expect.element(sheet.getByText(/Checking your progress/)).toBeVisible();
  expect(opener.isConnected).toBe(true);
  pending.resolve(first);
  await expect.element(sheet.getByText("Station 1")).toBeVisible();
  expect(close.element() === opener).toBe(true);
  await expect.element(close).toHaveFocus();
  expect(loadSeason).toHaveBeenCalledOnce();
});

it("identifies the parent series behind a release and keeps a general fallback after a missing season", async () => {
  const { readTarget, loadSeason, load } = render();
  readTarget.mockResolvedValue({ ...first, title: "Moon Chronicles" });
  loadSeason.mockResolvedValue({});
  await open.click();
  await expect.element(sheet.getByText(/No listings/)).toBeVisible();
  expect(sheet.element().textContent).toContain("Moon Chronicles");
  await sheet.getByRole("button", { name: "Check series listings" }).click();
  await expect.element(sheet.getByText("Series TV")).toBeVisible();
  await expect
    .element(sheet.getByText("Series listings by JustWatch", { exact: true }))
    .toBeVisible();
  expect(load).toHaveBeenCalledExactlyOnceWith(2);
});

it("removes a stale bookmark if a progress recheck fails", async () => {
  const { readTarget, loadSeason } = render();
  readTarget.mockResolvedValueOnce(first).mockRejectedValueOnce(Error("offline"));
  await open.click();
  await expect.element(sheet.getByText("Station 1")).toBeVisible();
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(sheet.getByText("Series TV")).toBeVisible();
  expect(sheet.element().textContent).not.toContain("S01E07");
  const pending = deferred<ViewingTarget>();
  readTarget.mockReturnValueOnce(pending.promise);
  await sheet.getByRole("button", { name: "Retry progress" }).click();
  await expect.element(sheet.getByText(/Checking your progress/)).toBeVisible();
  expect(sheet.element().textContent).not.toContain("S01E07");
  expect(loadSeason).toHaveBeenCalledOnce();
  pending.resolve(second);
  await expect.element(sheet.getByText("Station 2")).toBeVisible();
  await expect.element(sheet.getByText("S02E01")).toBeVisible();
});

it.each([100, 200])("keeps the episode code on one line at %i percent text", async (size) => {
  await page.viewport(360, 800);
  const { readTarget } = render();
  readTarget.mockResolvedValue(first);
  document.documentElement.style.fontSize = String(size) + "%";
  try {
    await open.click();
    const code = sheet.getByText("S01E07", { exact: true });
    await expect.element(code).toBeVisible();
    await document.fonts.ready;
    const range = document.createRange();
    range.selectNodeContents(code.element());
    expect(range.getClientRects()).toHaveLength(1);
    expect(sheet.element().scrollWidth).toBeLessThanOrEqual(sheet.element().clientWidth);
  } finally {
    document.documentElement.style.removeProperty("font-size");
  }
});

it("keeps a removed title pending refresh even when an older check returns late", async () => {
  const { readTarget, load, loadSeason } = render();
  const late = deferred<ViewingTarget>();
  readTarget
    .mockResolvedValueOnce(first)
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(null);
  await open.click();
  await expect.element(sheet.getByText("Station 1")).toBeVisible();

  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(sheet.getByText(/Checking your progress/)).toBeVisible();
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(refresh).toBeVisible();
  late.resolve(second);
  await new Promise(requestAnimationFrame);
  await expect.element(sheet.getByText("S01E07")).toBeVisible();
  await expect.element(sheet.getByText(/Your library now shows Series listings/)).toBeVisible();
  expect(sheet.getByRole("link").elements()).toHaveLength(0);
  expect(load).not.toHaveBeenCalled();
  await refresh.click();
  await expect.element(sheet.getByText("Series TV")).toBeVisible();
  await expect.element(sheet.getByText("S01E07")).not.toBeInTheDocument();
  expect(loadSeason).toHaveBeenCalledOnce();
  expect(load).toHaveBeenCalledExactlyOnceWith(2);
});
