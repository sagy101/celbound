import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { testDatabase, unlockHome } from "../e2e/app-fixture";
import { button, cinemaFixture, episodeVideo } from "./cinema-fixture";

const releases = [
  {
    id: "full",
    hash: "b".repeat(40),
    filename: "Lantern Post 2025 S01E02 1080p.webm",
    link: "https://real-debrid.com/d/full",
    download: "https://fixture.download.real-debrid.com/full",
  },
  {
    id: "small",
    hash: "c".repeat(40),
    filename: "Lantern Post 2025 S01E02 720p.webm",
    link: "https://real-debrid.com/d/small",
    download: "https://fixture.download.real-debrid.com/small",
  },
] as const;

async function connect(page: Page, baseURL: string | undefined) {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort(),
  );
  const fixture = await cinemaFixture(page, "fictional-release-account", releases);
  await unlockHome(page);
  await expect(page.locator(".key-guide:enabled")).toBeAttached();
  await page.goto("/show/3222");
  await expect(button(page, "Mark S01E02 watched")).toBeVisible();
  await button(page, "Settings").click();
  await page.getByLabel("Real-Debrid API token").fill(fixture.token);
  await button(page, "Connect Real-Debrid").click();
  await expect(button(page, "Test player")).toBeVisible();
  await page.keyboard.press("Escape");
  return fixture;
}

async function openPicker(page: Page) {
  await button(page, /^(Find a stream for|Play) S01E02$/).click();
  const group = page.getByRole("group", { name: "Choose a release" });
  await expect(group).toBeVisible();
  const options = group.getByRole("radio");
  await expect(options).toHaveCount(2);
  await expect(options.nth(0)).toHaveAccessibleName(/1080p/i);
  await expect(options.nth(1)).toHaveAccessibleName(/720p/i);
  await expect(group.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(page.getByLabel(/permission to play/)).toBeDisabled();
  await expect(button(page, "Play")).toBeDisabled();
  return options;
}

test.use({ reducedMotion: "reduce" });

test("a release requires its own permission and only the selected file plays", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  const writes: string[] = [];
  const media = new Set<string>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === "https://api.real-debrid.com" && request.method() === "POST")
      writes.push(url.pathname + "?" + (request.postData() ?? ""));
    if (request.resourceType() === "media") media.add(url.href);
  });
  try {
    db.exec(`INSERT INTO show VALUES(3222,'Lantern Post','Lantern Post','An island courier.',NULL,NULL,'Ended','2025-03-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
      INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
      VALUES(32221,3222,1,1,'Sunrise','2025-03-01'),(32222,3222,1,2,'Lantern Bay','2025-03-08')`);
    const fixture = await connect(page, baseURL);
    const permission = page.getByLabel(/permission to play/);
    const play = button(page, "Play");
    for (const dismiss of ["Escape", "Close"]) {
      const first = await openPicker(page);
      expect(writes).toEqual([]);
      await first.nth(1).click();
      await expect(first.nth(1)).toBeChecked();
      await expect(permission).not.toBeChecked();
      await expect(play).toBeDisabled();
      await permission.check();
      await expect(play).toBeEnabled();
      if (dismiss === "Escape") await page.keyboard.press("Escape");
      else
        await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
      await expect(first).toHaveCount(0);
      expect(writes).toEqual([]);
      expect(media.size).toBe(0);
    }

    const choices = await openPicker(page);
    await choices.nth(0).check();
    await expect(permission).not.toBeChecked();
    await permission.check();
    await expect(play).toBeEnabled();
    await choices.nth(1).click();
    await expect(choices.nth(1)).toBeChecked();
    await expect(choices.nth(0)).not.toBeChecked();
    await expect(permission).not.toBeChecked();
    await expect(play).toBeDisabled();
    await permission.check();
    await expect(play).toBeEnabled();
    expect(writes).toEqual([]);
    expect(media.size).toBe(0);

    await play.click();
    const selected = releases[1];
    const video = episodeVideo(page);
    await expect(video).toHaveJSProperty("currentSrc", selected.download);
    await play.click();
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(0.1);
    await button(page, "Pause").click();
    const cut = createHash("sha256")
      .update([selected.hash, 0, fixture.candidate.bytes].join(":"))
      .digest("hex");
    await expect
      .poll(() =>
        db.prepare("SELECT cut FROM playback_progress WHERE episode_id=32222").pluck().all(),
      )
      .toEqual([cut]);
    await page.keyboard.press("Escape");
    await expect(page.locator("iframe.cinema-media")).toHaveCount(0);
    expect([...media]).toEqual([selected.download]);
    expect(writes).toEqual([
      "/rest/1.0/unrestrict/link?" + new URLSearchParams([["link", selected.link]]).toString(),
    ]);
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3222");
    db.close();
  }
});
