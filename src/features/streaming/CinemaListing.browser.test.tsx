import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { cinemaQueue, cinemaSelected } from "../../tests/cinema-fixture";
import "../../ui/tokens.css";
import { CinemaContext, type CinemaAccess } from "../cinema/context";
import { ViewingContext } from "../settings/viewing";
import { episode, series } from "../show/components/catalog-fixture";
import { requestedTarget, type EpisodeChoice } from "./episode-request";
import { market } from "./viewing-fixture";
import { episodeOptions } from "./viewing-target";
import { WhereToWatch } from "./WhereToWatch";

const { showId, addedAt } = cinemaQueue;
const show = series("Sky Courier", {
  tmdbId: showId,
  addedAt,
  episodes: [
    episode(1, { showId, tmdbId: cinemaQueue.episodeId, name: "Beyond the Cloud Line" }),
    episode(2, { showId, tmdbId: cinemaSelected.episodeId, name: "Night Flight", watched: true }),
  ],
});
const today = "2026-12-16";
const first = {
  showId,
  addedAt,
  season: 1,
  episode: 1,
  episodeId: cinemaQueue.episodeId,
  intent: "episode",
};
const second = { ...first, episode: 2, episodeId: cinemaSelected.episodeId };
const directory = page.getByRole("button", { name: /Where to watch Sky Courier/ });
const sheet = page.getByRole("dialog");
const guide = sheet.getByRole("link", { name: "Open TMDB guide" });
const lookup = sheet.getByRole("button", { name: /Find.*S01E01/ });
const play = sheet.getByRole("button", { name: /Play S01E01/ });
const resume = sheet.getByRole("button", { name: "Resume S01E01 at 09:42 / 24:00", exact: true });

let cleanup: () => void;
afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty("font-size");
});

function render(season?: number) {
  const cinema = {
    status: "connected",
    preferences: { audio: "ja", subtitles: "en" },
    episode: vi.fn<CinemaAccess["episode"]>().mockReturnValue({ ready: false }),
    open: vi.fn<CinemaAccess["open"]>(),
    override: vi.fn<CinemaAccess["override"]>(),
    save: vi.fn<CinemaAccess["save"]>(),
    connect: vi.fn<CinemaAccess["connect"]>(),
    disconnect: vi.fn<CinemaAccess["disconnect"]>(),
  } satisfies CinemaAccess;
  const readTarget = vi.fn((id: number, season?: number, choice?: EpisodeChoice) =>
    Promise.resolve(requestedTarget(show, today, { id, season, choice })),
  );
  const loadSeason = vi.fn(() =>
    Promise.resolve({
      US: {
        link: "https://www.themoviedb.org/tv/3111/watch?locale=US",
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
  const viewing = { ...market, readTarget, loadSeason, services: [8] };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  function update(access: CinemaAccess | null) {
    flushSync(() => {
      root.render(
        <CinemaContext.Provider value={access}>
          <ViewingContext.Provider value={viewing}>
            <WhereToWatch
              id={showId}
              title={show.name}
              season={season}
              load={loadSeason}
              episodes={season ? episodeOptions(show, today, season) : []}
            />
          </ViewingContext.Provider>
        </CinemaContext.Provider>,
      );
    });
  }
  update(cinema);
  return { cinema, readTarget, loadSeason, update };
}

it("offers a deliberate lookup without promising playback or hiding episode destinations", async () => {
  const { cinema, update, loadSeason } = render();
  expect(cinema.episode).not.toHaveBeenCalled();
  await directory.click();
  await expect.element(guide).toBeVisible();
  expect(cinema.episode).toHaveBeenCalledWith(first);
  expect(cinema.open).not.toHaveBeenCalled();
  expect(play.all()).toHaveLength(0);
  expect(sheet.getByRole("combobox").all()).toHaveLength(0);
  await lookup.click();
  expect(cinema.open).toHaveBeenCalledExactlyOnceWith(first, lookup.element());
  cinema.episode.mockReturnValue(null);
  update({ ...cinema });
  await expect.element(sheet.getByRole("button", { name: "Close" })).toHaveFocus();
  expect(lookup.all()).toHaveLength(0);
  await expect.element(sheet.getByText("Beyond the Cloud Line")).toBeVisible();
  await expect
    .element(
      sheet.getByRole("link", {
        name: /Search Google for Sky Courier, season 1 episode 1 on Netflix/,
      }),
    )
    .toBeVisible();
  await expect.element(sheet.getByText("Season listings by JustWatch")).toBeVisible();
  expect(loadSeason).toHaveBeenCalledOnce();
  await userEvent.keyboard("{Escape}");
  await expect.element(directory).toHaveFocus();
});

it("keeps the directory alone for setup, paused shows, ambiguous coordinates and upcoming episodes", async () => {
  const { cinema, readTarget, update } = render();
  update({ ...cinema, status: "setup" });
  await directory.click();
  await expect.element(guide).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(directory).toHaveFocus();
  update(cinema);
  const target = requestedTarget(show, today, { id: showId });
  if (!target) throw Error("Missing tracked episode");
  for (const unavailable of [
    requestedTarget({ ...show, status: "paused", manualStatus: "paused" }, today, { id: showId }),
    { ...target, ambiguous: true as const },
    { ...target, episode: null, upcoming: "2027-01-01" },
  ]) {
    readTarget.mockResolvedValueOnce(unavailable);
    await directory.click();
    await expect.element(guide).toBeVisible();
    expect(sheet.getByRole("button").all()).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(directory).toHaveFocus();
  }
  expect(cinema.episode).not.toHaveBeenCalled();
  expect(cinema.open).not.toHaveBeenCalled();
});

it("overrides only the selected episode and restores its own preferences on return", async () => {
  const { cinema, update } = render(1);
  cinema.episode.mockImplementation((target) =>
    target.episodeId === second.episodeId
      ? { ready: true, tracks: { audio: "original", subtitles: "he" } }
      : { ready: true },
  );
  await directory.click();
  await expect.element(play).toBeVisible();
  await expect.element(sheet.getByRole("combobox", { name: /Audio.*S01E01/ })).toHaveValue("ja");
  const picker = sheet.getByRole("combobox", { name: "Episode", exact: true });
  await picker.selectOptions(String(second.episodeId));
  await expect.element(sheet.getByText("Night Flight")).toBeVisible();
  const audio = sheet.getByRole("combobox", { name: /Audio.*S01E02/ });
  const subtitles = sheet.getByRole("combobox", { name: /Subtitles.*S01E02/ });
  await expect.element(audio).toHaveValue("original");
  await expect.element(subtitles).toHaveValue("he");
  await subtitles.selectOptions("off");
  expect(cinema.override).toHaveBeenCalledExactlyOnceWith(second, {
    audio: "original",
    subtitles: "off",
  });
  expect(cinema.save).not.toHaveBeenCalled();
  expect(cinema.open).not.toHaveBeenCalled();
  const replay = sheet.getByRole("button", { name: "Replay S01E02" });
  await replay.click();
  expect(cinema.open).toHaveBeenCalledExactlyOnceWith(second, replay.element());
  await picker.selectOptions("");
  await expect
    .element(sheet.getByRole("combobox", { name: /Subtitles.*S01E01/ }))
    .toHaveValue("en");
  await play.click();
  expect(cinema.open).toHaveBeenLastCalledWith(first, play.element());
  update(null);
  await expect.element(sheet.getByRole("button", { name: "Close" })).toHaveFocus();
  await expect.element(guide).toBeVisible();
  expect(play.all()).toHaveLength(0);
  expect(sheet.getByRole("combobox").all()).toHaveLength(1);
});

it.each([100, 200])(
  "retains the resume action during a directory retry at %i percent text",
  async (size) => {
    await page.viewport(360, 800);
    document.documentElement.style.fontSize = String(size) + "%";
    const { cinema, loadSeason } = render();
    cinema.episode.mockReturnValue({ ready: true, progress: { position: 582, duration: 1440 } });
    loadSeason.mockRejectedValueOnce(Error("Offline"));
    await directory.click();
    await sheet.getByRole("button", { name: "Try again" }).click();
    await expect.element(guide).toBeVisible();
    await document.fonts.ready;
    expect(sheet.element().scrollWidth).toBeLessThanOrEqual(sheet.element().clientWidth);
    expect(cinema.open).not.toHaveBeenCalled();
    resume.element().focus();
    await userEvent.keyboard("{Enter}");
    expect(cinema.open).toHaveBeenCalledExactlyOnceWith(first, resume.element());
  },
);

it.each(["no-preference", "reduce"])(
  "opens the sheet from its trigger and returns focus with motion %s",
  async (motion) => {
    const { cinema } = render();
    const browser = cdp();
    await browser.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: motion }],
    });
    try {
      const trigger = directory.element();
      if (!(trigger instanceof HTMLButtonElement)) throw Error("Missing directory button");
      trigger.focus();
      trigger.click();
      const opening = sheet.element().getAnimations();
      expect(opening.length > 0).toBe(motion !== "reduce");
      await userEvent.keyboard("{Escape}");
      await expect.element(directory).toHaveFocus();
      expect(cinema.open).not.toHaveBeenCalled();
    } finally {
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);
