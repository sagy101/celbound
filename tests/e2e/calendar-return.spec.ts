import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";
import { basename, join } from "node:path";

test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, deviceScaleFactor: 3 });

for (const { distance, skip } of [{ distance: 0 }, { distance: 2 }, { distance: 2, skip: true }]) {
  test(
    skip
      ? "Skip to content keeps the selected month and airing position on Back"
      : "a Month jump keeps one visit and returns to the chosen airing, months ahead " +
          String(distance),
    async ({ page }) => {
      const dir = process.env.DATA_DIR;
      const pass = process.env.E2E_OWNER_PASSPHRASE;
      if (!dir || !basename(dir).startsWith("tracktv-auth-test-") || !pass)
        throw Error("Requires isolated browser test database");
      const db = new Database(join(dir, "tracktv.sqlite"), { fileMustExist: true });
      db.pragma("foreign_keys=ON");
      try {
        db.exec(
          `INSERT INTO show VALUES(783,'Sky Rail','Sky Rail','Night train',NULL,NULL,'Ended','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01')`,
        );
        const add =
          db.prepare(`INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
      VALUES(?,783,1,?,'Departure',?)`);
        const month = new Date();
        month.setUTCMonth(month.getUTCMonth() + distance, 1);
        const prefix = month.toISOString().slice(0, 8);
        for (let i = 1; i <= 28; i++) add.run(78300 + i, i, prefix + String(i).padStart(2, "0"));
        await page.emulateMedia({ reducedMotion: distance ? "reduce" : "no-preference" });
        await page.goto("/");
        await page.getByLabel("Passphrase").fill(pass);
        await page.getByRole("button", { name: "Unlock" }).click();
        await page.getByRole("link", { name: "Calendar", exact: true }).tap();
        const scale = page.getByRole("button", { name: "Month", exact: true });
        await scale.tap();
        for (let i = 0; i < distance; i++)
          await page.getByRole("button", { name: "Next month" }).tap();
        if (skip) {
          await page.getByRole("link", { name: "Skip to content" }).press("Enter");
          await expect(page.getByRole("main")).toBeFocused();
        }
        const date = page
          .getByRole("group", { name: "Air dates" })
          .getByRole("link", { name: /21 \w+, 1 episode/ });
        const visit = await page.evaluate(() => history.length);
        await date.tap();
        const agenda = page.locator("#airing-" + prefix + "21");
        await expect(agenda).toBeFocused();
        expect.soft(await page.evaluate(() => history.length)).toBe(visit);
        expect.soft(await page.evaluate(() => location.hash)).toBe(skip ? "#content" : "");
        if (distance)
          expect(await agenda.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
        const episode = agenda.getByRole("link", { name: /Sky Rail/ });
        await page.keyboard.press("Tab");
        await expect(episode).toBeFocused();
        const top = await episode.evaluate((el) => el.getBoundingClientRect().top);
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(/\/show\/783$/);
        await page.goBack();
        await expect(scale).toHaveAttribute("aria-pressed", "true", { timeout: 1600 });
        await expect(episode).toBeFocused({ timeout: 1800 });
        // The ink outline needs pale paper behind its bottom edge. Outside
        // the final row it disappears against the chapter background.
        const ink = await episode.evaluate((link) => {
          const day = link.closest("section");
          if (!day) throw Error("Missing agenda");
          const style = getComputedStyle(link);
          const width = parseFloat(style.outlineWidth);
          const edge =
            link.getBoundingClientRect().bottom + parseFloat(style.outlineOffset) + width;
          return { width, clearance: day.getBoundingClientRect().bottom - edge };
        });
        expect(ink.width).toBeGreaterThanOrEqual(2);
        expect(ink.clearance).toBeGreaterThanOrEqual(0);
        await expect(page.locator(".calendar-pager time")).toHaveAttribute(
          "datetime",
          prefix + "21",
        );
        expect(
          Math.abs((await episode.evaluate((el) => el.getBoundingClientRect().top)) - top),
        ).toBeLessThanOrEqual(1);
        await page.setViewportSize({ width: 1440, height: 900 });
        const fills = await episode.evaluate((link) => {
          link.scrollIntoView({ block: "center", behavior: "instant" });
          const panel = link.closest("ul");
          if (!panel) throw Error("Missing schedule");
          const box = panel.getBoundingClientRect();
          return link.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 6));
        });
        expect(fills).toBe(true);
        await page.goBack();
        if (skip) {
          await expect(page).toHaveURL(/\/calendar$/);
          await page.goBack();
        }
        await expect(page).toHaveURL(/\/$/);
      } finally {
        db.prepare("DELETE FROM show WHERE tmdb_id=783").run();
        db.close();
      }
    },
  );
}
