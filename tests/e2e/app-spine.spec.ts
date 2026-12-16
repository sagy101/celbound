import { expectZoomPan } from "./zoom-pan";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator } from "@playwright/test";
import Database from "better-sqlite3";
import { basename, join } from "node:path";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

async function swipe(link: Locator, direction: "left" | "right") {
  await link.scrollIntoViewIfNeeded();
  const box = await link.boundingBox();
  if (!box) throw Error("Missing spine link");
  const start = direction === "right" ? box.x + 48 : box.x + box.width - 20;
  const y = box.y + box.height / 2;
  const step = direction === "right" ? 24 : -24;
  expect(Math.min(start, start + step * 5)).toBeGreaterThan(32);
  const page = link.page();
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: start, y }],
    });
    for (let i = 1; i <= 5; i++)
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: start + i * step, y }],
      });
    await expect(link.locator("..")).toHaveAttribute("data-armed", "");
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await session.detach();
  }
}

test("Spines taps and swipes change one episode in place and Undo preserves imported and manual history", async ({
  page,
  baseURL,
}) => {
  const dir = process.env.DATA_DIR;
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!dir || !basename(dir).startsWith("tracktv-auth-test-") || !pass)
    throw Error("Requires isolated browser test database");
  const db = new Database(join(dir, "tracktv.sqlite"), { fileMustExist: true });
  db.pragma("foreign_keys=ON");
  try {
    db.exec(`INSERT INTO show VALUES(3141,'Midnight Reader','Midnight Reader','A book after dark.',NULL,NULL,'Ended','2020-01-01','["Adventure"]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
      INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
      (31411,3141,1,1,'Bookmark','2020-01-01'),
      (31412,3141,1,2,'By moonlight','2020-01-08'),
      (31413,3141,1,3,'Daybreak','2020-01-15');
      INSERT INTO watch_state VALUES(31411,1,'2020-01-02T12:00:00Z','import')`);
    const marks = db.prepare(
      "SELECT * FROM watch_state WHERE episode_id IN (31411,31412,31413) ORDER BY episode_id",
    );
    const activity = db.prepare("SELECT last_activity_at FROM show WHERE tmdb_id=3141");
    const snapshot = () => ({ marks: marks.all(), activity: activity.get() });
    const original = snapshot();
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort(),
    );
    await page.goto("/");
    await page.getByLabel("Passphrase").fill(pass);
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.locator(".key-guide:enabled")).toBeAttached();
    await page.getByRole("link", { name: "Library", exact: true }).tap();
    await page.getByLabel("Filter by title").fill("Midnight Reader");
    await page.getByRole("button", { name: "Spines" }).tap();

    const row = page.getByRole("listitem").filter({ hasText: "Midnight Reader" });
    const link = row.locator(':scope > a[href="/show/3141"]');
    const watch = row.getByRole("button", { name: /^Watch .* · Midnight Reader$/ });
    const unwatch = row.getByRole("button", { name: /^Unwatch .* · Midnight Reader$/ });
    const undo = page.getByRole("button", { name: /Undo/ });
    const checkTargets = async (next: string, previous: string) => {
      await expect(page).toHaveURL(/\/library$/);
      await expect(watch).toHaveAccessibleName(`Watch S01E${next} · Midnight Reader`);
      await expect(unwatch).toHaveAccessibleName(`Unwatch S01E${previous} · Midnight Reader`);
      await expect(watch).toBeEnabled();
      await expect(unwatch).toBeEnabled();
    };
    const watched = [...original.marks, { episode_id: 31412, watched: 1, source: "manual" }];
    await expect(link).toBeVisible();
    await expect(link.locator("button")).toHaveCount(0);
    await expect(watch).toBeVisible();
    await expect(unwatch).toBeVisible();
    await checkTargets("02", "01");
    const labels = await new AxeBuilder({ page })
      .include(".library-grid")
      .withRules(["label-content-name-mismatch"])
      .analyze();
    expect(labels.violations).toEqual([]);

    await expectZoomPan(link);
    await checkTargets("02", "01");
    expect(snapshot()).toEqual(original);

    await swipe(link, "right");
    await checkTargets("03", "02");
    await expect.poll(() => marks.all()).toMatchObject(watched);
    await undo.tap();
    await checkTargets("02", "01");
    await expect.poll(snapshot).toEqual(original);

    await swipe(link, "left");
    await expect(watch).toHaveAccessibleName("Watch S01E01 · Midnight Reader");
    await expect
      .poll(() => marks.all())
      .toMatchObject([{ episode_id: 31411, watched: 0, source: "manual" }]);
    await undo.tap();
    await checkTargets("02", "01");
    await expect.poll(snapshot).toEqual(original);

    // A held Enter must leave the first receipt intact when E03 takes E02's place.
    await watch.focus();
    await page.keyboard.down("Enter");
    await checkTargets("03", "02");
    await expect(watch).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await undo.click();
    await checkTargets("02", "01");
    await expect.poll(snapshot).toEqual(original);

    await watch.tap();
    await checkTargets("03", "02");
    await expect.poll(() => marks.all()).toMatchObject(watched);
    const manual = snapshot();
    await unwatch.tap();
    await checkTargets("02", "01");
    await expect
      .poll(() => marks.all())
      .toMatchObject([...original.marks, { episode_id: 31412, watched: 0, source: "manual" }]);
    await undo.tap();
    await checkTargets("03", "02");
    await expect.poll(snapshot).toEqual(manual);
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3141");
    db.close();
  }
});
