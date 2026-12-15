import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";
import { basename, join } from "node:path";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

test("Back restores the original season while a fresh Show entry and Jump follow progress", async ({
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
    db.exec(`INSERT INTO show VALUES(3111,'Midnight Ferry','Midnight Ferry','A ferry crosses at midnight.',NULL,NULL,'Ended','2020-01-01','["Adventure"]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
      INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
      (31111,3111,1,1,'Night tide','2020-01-01'),
      (31112,3111,2,1,'Morning light','2021-01-01')`);
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort(),
    );
    await page.goto("/");
    await page.getByLabel("Passphrase").fill(pass);
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.locator(".key-guide:enabled")).toBeAttached();

    const library = page.getByRole("link", { name: "Library", exact: true });
    const ferry = page
      .getByRole("link")
      .filter({ has: page.getByRole("heading", { name: "Midnight Ferry", exact: true }) });
    const second = page.getByRole("button", { name: /^Season 2 / });
    const morning = page.getByRole("heading", { name: "Morning light" });
    await library.tap();
    await ferry.press("Enter");
    await expect(page.getByRole("heading", { name: "Midnight Ferry", exact: true })).toBeFocused({
      timeout: 900,
    });
    const title = page.getByRole("heading", { name: "Midnight Ferry", level: 2 });
    await expect(title).toHaveCSS("outline-style", "solid");
    await expect(title).toHaveCSS(
      "outline-color",
      await title.evaluate((el) => getComputedStyle(el).color),
      { timeout: 800 },
    );
    await second.tap();
    await expect(morning).toBeVisible();

    await library.tap();
    await ferry.tap();
    await expect(page.getByRole("button", { name: /^Season 1 / })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await page.goBack();
    await expect(ferry).toBeVisible();
    await page.goBack();
    await expect(second).toHaveAttribute("aria-expanded", "true");
    await expect(morning).toBeVisible();

    await page.getByRole("button", { name: "Jump to S01E01" }).tap();
    await expect(page.getByRole("heading", { name: "Night tide" })).toBeFocused();
    await expect(page.getByRole("button", { name: "Mark S01E01 watched" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});
