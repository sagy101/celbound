import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";
import { basename, join } from "node:path";

test("an open Calendar rechecks the selected month even when today's schedule is unchanged", async ({
  page,
}) => {
  const dir = process.env.DATA_DIR;
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!dir || !basename(dir).startsWith("tracktv-auth-test-") || !pass)
    throw Error("Requires isolated browser test database");
  const db = new Database(join(dir, "tracktv.sqlite"), { fileMustExist: true });
  db.pragma("foreign_keys=ON");
  try {
    db.exec(`INSERT INTO show VALUES(682,'Moon Train','Moon Train','A rail journey.',NULL,NULL,'Ended','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
      INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
      VALUES(6821,682,1,1,'Station','2026-10-08')`);
    await page.clock.install({ time: new Date("2026-12-14T12:00:00Z") });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/");
    await page.getByLabel("Passphrase").fill(pass);
    await page.getByRole("button", { name: "Unlock" }).click();
    await page.getByRole("link", { name: "Calendar", exact: true }).click();
    await page.getByRole("button", { name: "Month", exact: true }).click();
    const previous = page.getByRole("button", { name: "Previous month" });
    await previous.click();
    await previous.click();
    const row = page.getByRole("link", { name: /Moon Train/ });
    await expect(row).toBeVisible();
    await expect(row).not.toHaveAccessibleName(/Watched/);
    await row.focus();
    db.exec("INSERT INTO watch_state VALUES(6821,1,'2026-12-14','manual')");
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(row).toHaveAccessibleName(/Watched/);
    await expect(row).toBeFocused();
    await expect(page.getByRole("heading", { name: "October 2026" })).toBeVisible();
    await expect(page.getByText("1 of 1 watched")).toBeVisible();
  } finally {
    db.prepare("DELETE FROM show WHERE tmdb_id=682").run();
    db.close();
  }
});
