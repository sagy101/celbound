import { test, expect } from "@playwright/test";
import Database from "better-sqlite3";
import { join, basename } from "node:path";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

test("finish votes survive reload, respect the latest tab and keep episode Undo available", async ({
  page,
}, info) => {
  const dir = process.env.DATA_DIR;
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!dir || !basename(dir).startsWith("tracktv-auth-test-") || !pass)
    throw Error("Requires isolated browser test database");
  const db = new Database(join(dir, "tracktv.sqlite"), { fileMustExist: true });
  db.pragma("foreign_keys=ON");
  try {
    db.exec(`INSERT INTO show VALUES(3109,'Summer Train','Summer Train','A young apprentice leaves home to find the last summer train.',NULL,NULL,'Ended','2020-01-01','["Adventure"]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
      INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
      (31091,3109,1,1,'Arrival','2020-01-01')`);
    await page.goto("/");
    await page.getByLabel("Passphrase").fill(pass);
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.getByRole("link", { name: "Library", exact: true })).toBeVisible();
    await page.goto("/show/3109");
    const mark = page.getByRole("button", { name: "Mark S01E01 watched", exact: true });
    const up = page.getByRole("button", { name: "More like this" });
    const down = page.getByRole("button", { name: "Less like this" });
    await expect(mark).toBeVisible();
    await expect(up).toHaveCount(0);
    await page.getByRole("button", { name: /Next episode .*Mark watched/ }).focus();
    await page.keyboard.down("Enter");
    await expect(page.getByRole("group", { name: "Rate this series" })).toBeFocused({
      timeout: 1800,
    });
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(up).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("Tab");
    await expect(up).toBeFocused();
    await up.tap();
    await expect(up).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Undo", exact: true }).tap();
    await expect(mark).toBeEnabled();
    await expect(up).toHaveCount(0);
    await mark.tap();
    await expect(up).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(up).toHaveAttribute("aria-pressed", "true");
    await up.focus();
    await page.keyboard.press("Enter");
    await expect(up).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.down("Enter");
    await expect(up).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.reload();
    await expect(up).toHaveAttribute("aria-pressed", "true", { timeout: 1000 });
    await page.screenshot({ path: info.outputPath("completed-phone.png") });
    const second = await page.context().newPage();
    await second.goto("/show/3109");
    const stale = second.getByRole("button", { name: "More like this" });
    const updated = second.getByRole("button", { name: "Less like this" });
    await expect(stale).toHaveAttribute("aria-pressed", "true");
    await expect(
      second.getByRole("group", { name: "Rate this series" }).getByRole("button"),
    ).toHaveCount(2);
    await down.tap();
    await expect(down).toHaveAttribute("aria-pressed", "true");
    await stale.tap();
    await expect(second.getByText(/changed in another tab/)).toBeVisible();
    await expect(updated).toHaveAttribute("aria-pressed", "true");
    await updated.tap();
    await expect(second.getByText("Vote cleared")).toBeVisible();
    await expect(updated).toHaveAttribute("aria-pressed", "false");
    await second.close();
    await page.reload();
    await expect(down).toHaveAttribute("aria-pressed", "false");
    await expect(
      page.getByRole("button", { name: "Mark S01E01 unwatched", exact: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: info.outputPath("completed-wide.png") });
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3109; DELETE FROM kv WHERE key='show.finish/3109'");
    db.close();
  }
});
