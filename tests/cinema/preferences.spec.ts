import { expect, test, type Page } from "@playwright/test";
import { testDatabase } from "../e2e/app-fixture";
import { button, connectCinema, episodeVideo, seedCinema } from "./cinema-fixture";

test.use({ reducedMotion: "reduce" });

function choice(page: Page, name: string) {
  return page.getByRole("combobox", { name, exact: true });
}

async function expectSettings(page: Page) {
  await expect(choice(page, "Audio")).toHaveValue("en");
  await expect(choice(page, "Subtitles")).toHaveValue("off");
  await expect(choice(page, "Viewing country")).toHaveValue("JP");
  await expect(page.getByText("2 selected", { exact: true })).toBeVisible();
}

async function openSecondEpisode(page: Page) {
  await button(page, "Where to watch Sky Courier · Season 1").click();
  const directory = page.getByRole("dialog", { name: "Sky Courier · Season 1" });
  await choice(page, "Episode").selectOption({ label: "02" });
  await directory.getByRole("button", { name: "Find a stream for S01E02" }).click();
  await expect(page.getByLabel(/permission to play/)).toBeVisible();
  await page.keyboard.press("Escape");
  const audio = choice(page, "Audio preference for S01E02");
  const subtitles = choice(page, "Subtitles preference for S01E02");
  await expect(audio).toHaveValue("en");
  await expect(subtitles).toHaveValue("off");
  return { audio, subtitles, directory };
}

async function overrideEpisode(page: Page) {
  const { audio, subtitles, directory } = await openSecondEpisode(page);
  await audio.selectOption("ja");
  await subtitles.selectOption("he");
  const episode = choice(page, "Episode");
  await episode.selectOption({ label: "01" });
  await expect(directory.getByRole("button", { name: "Find a stream for S01E01" })).toBeVisible();
  await expect(audio).toHaveCount(0);
  await episode.selectOption({ label: "02" });
  await expect(audio).toHaveValue("ja");
  await expect(subtitles).toHaveValue("he");

  await directory.getByRole("button", { name: "Play S01E02" }).click();
  await page.getByLabel(/permission to play/).check();
  await button(page, "Play").click();
  const video = episodeVideo(page);
  await expect(page.getByRole("combobox", { name: /Subtitles S01E02/ })).toHaveValue("off");
  await video.evaluate((element: HTMLVideoElement) => {
    element.addTextTrack("subtitles", "Hebrew", "he");
  });
  await expect(page.getByRole("combobox", { name: /Subtitles S01E02/ })).toHaveValue("he");
  await page.keyboard.press("Escape");
  await expect(subtitles).toHaveValue("he");
  await page.keyboard.press("Escape");
}

async function reconnect(page: Page, token: string) {
  await button(page, "Settings").click();
  const field = page.getByLabel("Real-Debrid API token");
  await expect(field).toHaveValue("");
  await field.fill(token);
  await button(page, "Connect Real-Debrid").click();
  await expectSettings(page);
  await page.keyboard.press("Escape");
}

test("the guide override stays with one episode and saved defaults survive a fresh connection", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  const viewing = JSON.stringify({ country: "JP", services: [8, 19], revision: 4 });
  const read = db.prepare<[string], { value: string }>("SELECT value FROM kv WHERE key=?");
  try {
    seedCinema(db);
    db.prepare("INSERT INTO kv(key,value) VALUES('settings.viewing',?)").run(viewing);
    const research = read.get("research/control");
    const fixture = await connectCinema(page, baseURL);
    await choice(page, "Audio").selectOption("en");
    await choice(page, "Subtitles").selectOption("off");
    await button(page, "Save playback").click();
    await expect(page.getByText("Playback saved.")).toBeVisible();
    await expectSettings(page);
    await page.keyboard.press("Escape");

    await overrideEpisode(page);
    await button(page, "Settings").click();
    await expectSettings(page);
    await button(page, "Disconnect").click();
    await expect(page.getByLabel("Real-Debrid API token")).toHaveValue("");
    await expect(choice(page, "Audio")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(button(page, /^(Play|Replay|Resume|Find a stream for) S01/)).toHaveCount(0);
    await reconnect(page, fixture.token);
    await openSecondEpisode(page);
    await page.keyboard.press("Escape");

    // A reload drops the live connection but preserves the saved language defaults.
    const requests = [...fixture.calls];
    await page.reload();
    await expect(button(page, "Mark S01E02 watched")).toBeVisible();
    await expect(button(page, /^(Play|Replay|Resume|Find a stream for) S01/)).toHaveCount(0);
    expect(fixture.calls).toEqual(requests);
    await reconnect(page, fixture.token);
    expect(read.get("settings.viewing")?.value).toBe(viewing);
    expect(read.get("research/control")).toEqual(research);
    expect(db.prepare("SELECT episode_id FROM watch_state").all()).toEqual([]);
  } finally {
    db.exec(
      "DELETE FROM show WHERE tmdb_id=3111; DELETE FROM kv WHERE key IN ('settings.viewing','settings.playback')",
    );
    db.close();
  }
});
