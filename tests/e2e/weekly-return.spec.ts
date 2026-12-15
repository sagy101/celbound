import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";
import { basename, join } from "node:path";

test("Back restores the weekly airing link after keyboard entry only", async ({ page }) => {
  const dir = process.env.DATA_DIR;
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!dir || !basename(dir).startsWith("tracktv-auth-test-") || !pass)
    throw Error("Requires isolated browser test database");
  const db = new Database(join(dir, "tracktv.sqlite"), { fileMustExist: true });
  try {
    db.exec(`INSERT INTO show VALUES(917,'Clockwork','Clockwork','A clock.',NULL,NULL,'Returning Series','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
      INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
      VALUES(9170,917,1,1,'Opening',date('now','-1 day')),
        (9171,917,1,2,'First chime',date('now','+2 days')),
        (9172,917,1,3,'Second chime',date('now','+3 days')),
        (9173,917,1,4,'Nightfall',date('now','+4 days'))`);
    await page.setViewportSize({ width: 800, height: 380 });
    await page.goto("/");
    await page.getByLabel("Passphrase").fill(pass);
    await page.getByRole("button", { name: "Unlock" }).click();
    await page.locator(".key-guide:enabled").waitFor({ state: "attached" });
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    const link = page.getByRole("link", { name: "Airing next 7 days" });
    const week = page.getByRole("button", { name: "Week", exact: true });
    await page.evaluate(() => document.fonts.ready);
    await link.focus();
    await link.evaluate((el) => {
      const edge = document.querySelector(".mast")?.getBoundingClientRect().top;
      if (!edge) throw Error("Missing bottom navigation");
      window.scrollBy({ top: el.getBoundingClientRect().bottom - edge + 8, behavior: "instant" });
    });
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await link.press("Enter");
    await expect(week).toBeVisible();
    const stamp = page.locator(".calendar-pager time");
    const first = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    await expect(stamp).toHaveAttribute("datetime", first, { timeout: 1500 });
    await expect(page.getByRole("link", { name: /First chime/ })).toBeVisible();
    await page.getByRole("button", { name: "Back to today" }).click();
    await expect(stamp).toHaveText("Today");
    await page.setViewportSize({ width: 800, height: 360 });
    await page.goBack();
    await expect(link).toBeFocused({ timeout: 1500 });
    await expect(link).toBeInViewport();
    expect(
      await link.evaluate((el) => {
        const { x, width, top, bottom } = el.getBoundingClientRect();
        return [top + 1, bottom - 1].every((y) =>
          el.contains(document.elementFromPoint(x + width / 2, y)),
        );
      }),
    ).toBe(true);
    // The printed cover is still on screen when the schedule moves to the next week.
    db.exec(
      "UPDATE episode SET air_date = date('now','+7 days') WHERE show_id=917 AND episode_number>1",
    );
    const last = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    await link.click();
    await expect(week).toBeVisible();
    await expect(stamp).toHaveAttribute("datetime", last, { timeout: 1500 });
    await expect(page.getByRole("link", { name: /Nightfall/ })).toBeVisible();
    await page.goBack();
    await expect(link).toBeVisible();
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              done();
            }),
          ),
        ),
    );
    await expect(link).not.toBeFocused();
    await page.getByRole("link", { name: "Calendar", exact: true }).click();
    await expect(stamp).toHaveText("Today");
  } finally {
    db.exec("DELETE FROM episode WHERE show_id=917; DELETE FROM show WHERE tmdb_id=917");
    db.close();
  }
});
