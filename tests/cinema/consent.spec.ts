import { expect, test, type Page } from "@playwright/test";
import { researchEvent } from "../../src/features/research/events";
import { testDatabase } from "../e2e/app-fixture";
import { button, connectCinema, episodeVideo, seedCinema } from "./cinema-fixture";
import { hosted, withHostedServer } from "./hosted-server";

test.use({ reducedMotion: "reduce" });

async function enroll(page: Page, signals: "cinema" | "navigation" = "cinema") {
  await button(page, "Recommendation research").click();
  const panel = page.getByRole("region", { name: "Recommendation research" });
  const collect = panel.getByRole("switch", { name: "Collect signals" });
  await expect(collect).not.toBeChecked();
  await expect(panel.getByRole("checkbox", { checked: true })).toHaveCount(0);
  const cinema = signals === "cinema";
  const label = cinema
    ? "Include Cinema playback and search diagnostics"
    : "Include navigation and media";
  await panel.getByRole("checkbox", { name: label, exact: true }).check();
  await collect.click();
  const confirmation = page.getByRole("dialog", { name: "Start collecting?" });
  if (cinema)
    await expect(confirmation).toContainText(
      /Cinema.+positions.+language choices.+search.+accepted or rejected/i,
    );
  else await expect(confirmation).not.toContainText("Cinema");
  await button(page, "Start collecting").click();
  await expect(collect).toBeChecked();
  await expect(panel).toContainText(
    cinema
      ? /Archive picks off.+Navigation and media off.+Provider details off.+Cinema playback on.+Cinema search diagnostics on/
      : /Navigation and media on.+Cinema playback off.+Cinema search diagnostics off/,
  );
}

async function searchEpisodes(page: Page) {
  // Episode one is in this library but absent from the provider's season listing.
  const guide = page.locator(".show-episodes");
  await guide.getByRole("button", { name: "Find a stream for S01E01", exact: true }).click();
  await expect(page.getByText(/No confirmed stream for this episode/)).toBeVisible();
  await page.keyboard.press("Escape");
  await guide.getByRole("button", { name: "Find a stream for S01E02", exact: true }).click();
  await expect(page.getByLabel(/permission to play/)).toBeVisible();
}

async function watchEpisode(page: Page, started: () => boolean) {
  await page.getByLabel(/permission to play/).check();
  await button(page, "Play").click();
  const video = episodeVideo(page);
  const captions = page.getByRole("combobox", { name: /Subtitles S01E02/ });
  await expect(captions).toHaveValue("off");
  // Add captions to the local clip through the browser’s native text-track API.
  await video.evaluate((element: HTMLVideoElement) => {
    element.addTextTrack("subtitles", "Hebrew", "he");
  });
  await captions.selectOption("he");
  await button(page, "Play").click();
  await expect
    .poll(() =>
      video.evaluate((element: HTMLVideoElement) =>
        element.played.length ? element.played.end(0) : 0,
      ),
    )
    .toBeGreaterThan(0.1);
  await expect.poll(started).toBe(true);
  await button(page, "Pause").click();
  await captions.selectOption("off");
  await button(page, "Play").click();
  await expect(page.getByText("S01E02 marked watched")).toBeVisible({ timeout: 9000 });
  await page.keyboard.press("Escape");
}

test("Cinema consent records playback separately from manual marks and deletion keeps both watches", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  const rows = db.prepare<[], { value: string }>(
    "SELECT value FROM kv WHERE key GLOB 'research/event/*' ORDER BY rowid",
  );
  const events = () => rows.all().map(({ value }) => researchEvent.parse(JSON.parse(value)));
  const playback = () =>
    events().flatMap(({ scope, payload }) =>
      scope === "cinema" && payload.kind === "cinema" ? [payload] : [],
    );
  const linked = () =>
    db.prepare("SELECT episode_id FROM playback_session WHERE consent IS NOT NULL").pluck().all();
  try {
    seedCinema(db);
    const fixture = await connectCinema(page, baseURL);
    await enroll(page);
    await page.keyboard.press("Escape");

    await searchEpisodes(page);
    const search = { kind: "cinema-search", tmdbId: 3111, season: 1, intent: "episode" };
    expect(events().map(({ scope, payload }) => ({ scope, payload }))).toStrictEqual([
      {
        scope: "cinema",
        payload: {
          ...search,
          episodeId: 31111,
          episode: 1,
          outcome: "unmapped",
          total: 0,
          accepted: 0,
          candidates: [],
        },
      },
      {
        scope: "cinema",
        payload: {
          ...search,
          episodeId: 31112,
          episode: 2,
          outcome: "matches",
          total: 1,
          accepted: 1,
          candidates: [{ rank: 1, container: "webm", resolution: "other", reason: "accepted" }],
        },
      },
    ]);
    const stored = JSON.stringify(rows.all());
    for (const marker of [
      fixture.token,
      fixture.candidate.filename,
      fixture.candidate.hash,
      "Sky Courier",
      "The Old Hangar",
      "real-debrid.com",
      "torrentio.strem.fun",
    ])
      expect(stored.includes(marker)).toBe(false);
    expect(fixture.calls).not.toContain("unrestrict/link");
    await watchEpisode(page, () => playback().some((event) => event.event === "start"));
    await expect.poll(() => playback().map((event) => event.event)).toContain("end");
    await button(page, "Mark S01E01 watched").click();
    await expect
      .poll(() => events().filter((event) => event.scope === "library"))
      .toMatchObject([
        { payload: { kind: "tracking", gesture: "single", changes: [{ episodeId: 31111 }] } },
      ]);
    const data = playback();
    expect(data.map((event) => event.event)).toEqual(
      expect.arrayContaining(["start", "pause", "resume", "end"]),
    );
    expect(data.filter((event) => event.event === "tracks").map((event) => event.tracks)).toEqual([
      { audio: "original", subtitles: "he" },
      { audio: "original", subtitles: "off" },
    ]);
    expect(data.filter((event) => event.completion)).toMatchObject([
      { tmdbId: 3111, episodeId: 31112, completion: "measured", rewatch: false },
    ]);
    expect(new Set(events().map((event) => event.scope))).toEqual(new Set(["library", "cinema"]));
    expect(new Set(events().map((event) => event.interval)).size).toBe(1);
    expect(JSON.stringify(rows.all())).not.toContain(fixture.token);
    expect(linked()).toEqual([31112]);

    await button(page, "Settings").click();
    await button(page, "Recommendation research").click();
    await button(page, "Delete research data").click();
    await button(page, "Confirm deletion").click();
    await expect(page.getByRole("switch", { name: "Collect signals" })).not.toBeChecked();
    expect(events()).toEqual([]);
    expect(db.prepare("SELECT 1 FROM kv WHERE key GLOB 'research/cinema*'").get()).toBeUndefined();
    expect(linked()).toEqual([]);
    expect(
      db
        .prepare("SELECT episode_id FROM watch_state WHERE watched = 1 ORDER BY episode_id")
        .pluck()
        .all(),
    ).toEqual([31111, 31112]);
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});

test("navigation research alone saves no Cinema searches", async () => {
  await withHostedServer(async (page, db) => {
    seedCinema(db);
    const fixture = await connectCinema(page, hosted);
    await enroll(page, "navigation");
    await page.keyboard.press("Escape");
    await searchEpisodes(page);
    await page.keyboard.press("Escape");
    await expect(button(page, "Play S01E02")).toBeVisible();
    expect(fixture.calls).toEqual(["user", "torrents?limit=5000", "torrents/info/test"]);
    expect(db.prepare("SELECT key FROM kv WHERE key GLOB 'research/event/*'").all()).toEqual([]);
  });
});

test("Test player plays local sound and captions without sending activity to the account or study", async () => {
  await withHostedServer(async (page, db) => {
    seedCinema(db);
    const fixture = await connectCinema(page, hosted);
    await enroll(page);
    const calls = [...fixture.calls];
    await button(page, "Test player").click();
    const picture = page.locator("video");
    const captions = page.getByRole("combobox", { name: "Subtitles Playback test" });
    await expect(captions).toHaveValue("en", { timeout: 3000 });
    await expect(picture).toHaveJSProperty("paused", true);
    await expect(page.locator("iframe.cinema-media")).toHaveCount(0);
    await expect(
      page.getByText("Play four quiet tones and check the captions. Nothing is saved."),
    ).toBeVisible({ timeout: 1200 });
    await button(page, "Play").click();
    // Analyse decoded samples without routing the tone to the test machine’s speakers.
    const amplitude = await picture.evaluate(async (video: HTMLVideoElement) => {
      const audio = new AudioContext();
      try {
        await audio.resume();
        const analyser = audio.createAnalyser();
        audio.createMediaElementSource(video).connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        for (let frame = 0; frame < 60; frame++) {
          await new Promise(requestAnimationFrame);
          analyser.getFloatTimeDomainData(samples);
          const peak = Math.max(...samples);
          if (peak > 0.001) return peak;
        }
        return 0;
      } finally {
        await audio.close();
      }
    });
    expect(amplitude).toBeGreaterThan(0.001);
    await button(page, "Pause").click();
    const cue = () =>
      picture.evaluate((video: HTMLVideoElement) => {
        const current = video.textTracks[0]?.activeCues?.[0];
        return current instanceof VTTCue ? current.text : "";
      });
    await expect.poll(cue).toMatch(/blue/i);
    const slider = page.getByRole("slider");
    const width = await slider.evaluate((bar) => bar.clientWidth);
    await slider.click({ position: { x: Math.floor(width * 0.85), y: 22 } });
    await expect.poll(cue).toMatch(/orange/i);
    await captions.selectOption("off");
    await expect.poll(cue).toBe("");
    await page.keyboard.press("Escape");
    await expect(button(page, "Test player")).toBeFocused();
    expect(fixture.calls).toEqual(calls);
    expect(fixture.ranges).toEqual([]);
    expect(db.prepare("SELECT episode_id FROM playback_session").all()).toEqual([]);
    expect(db.prepare("SELECT episode_id FROM playback_progress").all()).toEqual([]);
    expect(db.prepare("SELECT episode_id FROM watch_state").all()).toEqual([]);
    expect(db.prepare("SELECT key FROM kv WHERE key GLOB 'research/event/*'").all()).toEqual([]);
  });
});
