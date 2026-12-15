import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";
import { basename, join } from "node:path";

// Playwright keeps every Chromium tab foregrounded. Drive the lifecycle boundary
// explicitly while the two signed-in clients read and write through the real server.
async function resume(page: Page) {
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

test("two separate sign-ins agree on the next episode and preserve imported history", async ({
  browser,
  page: desktop,
  baseURL,
}) => {
  const dir = process.env.DATA_DIR;
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!dir || !basename(dir).startsWith("tracktv-auth-test-") || !pass || !baseURL)
    throw Error("Requires isolated browser test database");
  const mobile = await browser.newContext({
    baseURL,
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const db = new Database(join(dir, "tracktv.sqlite"), { fileMustExist: true });
  db.pragma("foreign_keys=ON");
  try {
    db.exec(`INSERT INTO show VALUES(681,'Sea Lantern','Sea Lantern','Two readers.',NULL,NULL,'Returning Series','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
    (6811,681,1,1,'Harbor','2020-01-01'),(6812,681,1,2,'Tide','2020-01-02'),
    (6813,681,1,3,'Sails','2020-01-03'),(6814,681,1,4,'Landfall','2020-01-04');
    INSERT INTO watch_state VALUES(6811,1,'2020-01-01','import')`);
    const phone = await mobile.newPage();
    const next = (p: Page, n: number) =>
      p.getByRole("button", {
        name: "Mark Sea Lantern season 1 episode " + String(n) + " watched",
      });
    for (const client of [desktop, phone]) {
      await client.goto("/");
      await client.getByLabel("Passphrase").fill(pass);
      await client.getByRole("button", { name: "Unlock" }).click();
      await expect(next(client, 2)).toBeEnabled();
    }
    const documents: string[] = [];
    for (const client of [desktop, phone]) {
      client.on("request", (request) => {
        if (request.isNavigationRequest()) documents.push(request.url());
      });
    }
    // A first return can be in flight when the reader switches devices again.
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await desktop.route(
      "**/_serverFn/**",
      async (route) => {
        const response = await route.fetch();
        await held;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await resume(desktop);
    try {
      await expect(desktop.getByText("Checking for updates…")).toBeVisible();
      await next(phone, 2).tap();
      await expect(phone.getByRole("button", { name: "Undo" })).toBeVisible();
      await resume(desktop);
    } finally {
      release();
    }
    await expect(next(desktop, 3)).toBeEnabled();
    await expect(desktop.getByText("Issue updated")).toBeVisible();
    await next(desktop, 3).click();
    const undo = desktop.getByRole("button", { name: "Undo" });
    await expect(undo).toBeVisible();
    await mobile.setOffline(true);
    await expect.poll(() => phone.evaluate(() => navigator.onLine)).toBe(false);
    await resume(phone);
    await expect(next(phone, 3)).toBeEnabled();
    await mobile.setOffline(false);
    await expect(next(phone, 4)).toBeEnabled();
    await expect(phone.getByText("Issue updated")).toBeVisible();
    await expect(phone.getByRole("button", { name: "Undo" })).toBeEnabled();
    expect(documents).toEqual([]);
    // A cold launch must agree with the still-open phone after Undo.
    await next(phone, 4).tap();
    await phone.getByRole("button", { name: "Undo" }).tap();
    await expect(next(phone, 4)).toBeEnabled();
    await desktop.reload();
    await expect(next(desktop, 4)).toBeEnabled();
    expect(
      db
        .prepare(
          "SELECT episode_id,source FROM watch_state WHERE episode_id BETWEEN 6811 AND 6814 AND watched=1 ORDER BY episode_id",
        )
        .all(),
    ).toEqual([
      { episode_id: 6811, source: "import" },
      { episode_id: 6812, source: "manual" },
      { episode_id: 6813, source: "manual" },
    ]);
  } finally {
    db.prepare("DELETE FROM show WHERE tmdb_id=681").run();
    db.close();
    await mobile.close();
  }
});
