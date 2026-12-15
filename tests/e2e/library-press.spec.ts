import { expect, test, type Page } from "@playwright/test";
import { clearCollection, collection, openCollection } from "./library-fixture";

test.use({
  viewport: { width: 360, height: 800 },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 3,
});

async function afterTouch(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );
}

test.afterEach(() => {
  clearCollection();
});

for (const action of ["Watch", "Unwatch"]) {
  test(
    "a Library refresh during a held " + action + " cannot write the replacement episode",
    async ({ page }) => {
      await openCollection(page, (db) => {
        db.exec(`INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
        (750001,75000,1,1,'Arrival','2020-01-01'),(750002,75000,1,2,'Search','2020-01-08'),
        (750003,75000,1,3,'Departure','2020-01-15');
        INSERT INTO watch_state VALUES(750001,1,'2020-01-02','import')`);
      });
      await page.getByLabel("Show status").selectOption("all");
      await page.getByLabel("Filter by title").fill("Winter volume 000");
      await page.getByRole("button", { name: "Spines" }).tap();
      const control = (n: number) =>
        page.getByRole("button", {
          name: action + " S01E0" + String(n) + " · Winter volume 000",
          exact: true,
        });
      const before = action === "Watch" ? 2 : 1;
      const original = control(before);
      const replacement = control(before + 1);
      await expect(original).toBeEnabled();
      const box = await original.boundingBox();
      if (!box) throw Error("Missing episode button");
      const cdp = await page.context().newCDPSession(page);
      const db = collection();
      try {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
        });
        // The other device has just finished episode 2. Refresh the still-open shelf.
        db.exec("INSERT INTO watch_state VALUES(750002,1,'2026-01-01','manual')");
        await page.evaluate(() => {
          document.dispatchEvent(new Event("visibilitychange"));
        });
        await expect(replacement).toBeEnabled();
        let writes = 0;
        page.on("request", (request) => {
          if (request.method() === "POST") writes++;
        });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        // Let the browser deliver the compatibility click before the next deliberate tap.
        await afterTouch(page);
        expect(writes).toBe(0);
        await replacement.tap({ timeout: 2500 });
        await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
        expect(writes).toBe(1);
        const marks = () =>
          db
            .prepare(
              "SELECT episode_id FROM watch_state WHERE watched=1 AND episode_id BETWEEN 750001 AND 750003 ORDER BY episode_id",
            )
            .pluck()
            .all();
        expect(marks()).toEqual(action === "Watch" ? [750001, 750002, 750003] : [750001]);
        await page.getByRole("button", { name: "Undo" }).tap();
        await expect.poll(marks).toEqual([750001, 750002]);
      } finally {
        db.close();
        await cdp.detach();
      }
    },
  );
}

for (const layout of ["Spines", "Posters"]) {
  test(
    "a held " + layout + " title never opens the next book when its row disappears",
    async ({ page }) => {
      await openCollection(page);
      if (layout === "Spines") await page.getByRole("button", { name: "Spines" }).tap();
      const first = page.locator('a[href="/show/75000"]');
      const second = page.locator('a[href="/show/75001"]');
      await expect(first).toBeVisible();
      const box = await first.boundingBox();
      if (!box) throw Error("Missing volume");
      const cdp = await page.context().newCDPSession(page);
      const db = collection();
      try {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x: box.x + box.width / 2, y: box.y + 24 }],
        });
        // The current filter drops the first volume as another device changes its status.
        db.exec("UPDATE show SET manual_status='dropped' WHERE tmdb_id=75000");
        await page.evaluate(() => {
          document.dispatchEvent(new Event("visibilitychange"));
        });
        await expect(first).toHaveCount(0);
        await expect(second).toBeVisible();
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await afterTouch(page);
        await expect(page).toHaveURL(/\/library$/, { timeout: 650 });
        await second.tap({ timeout: 1800 });
        await expect(page).toHaveURL(/\/show\/75001$/);
      } finally {
        db.close();
        await cdp.detach();
      }
    },
  );
}
