import { expect, test, type Page } from "@playwright/test";
import { clearCollection, openCollection } from "./library-fixture";

test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, reducedMotion: "reduce" });
test.afterEach(clearCollection);

async function delayNextRead(page: Page) {
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  await page.route(
    "**/_serverFn/**",
    async (route) => {
      await gate;
      await route.continue();
    },
    { times: 1 },
  );
  return release;
}

for (const visit of ["Back", "reload"])
  test(
    "a slow foreground check keeps the latest scroll position through " + visit,
    async ({ page }) => {
      await openCollection(page);
      const book = page.locator("[data-volume]").nth(64);
      await book.evaluate((el) => {
        el.scrollIntoView({ block: "center", behavior: "instant" });
      });
      await page.evaluate(() => new Promise(requestAnimationFrame));
      const release = await delayNextRead(page);
      const notice = page.getByText("Checking for updates…");
      let y: number;
      try {
        await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
        await expect(notice).toBeVisible();
        y = await page.evaluate(() => {
          const before = scrollY;
          scrollBy({ top: 650, behavior: "instant" });
          if (scrollY !== before + 650) throw Error("Shelf did not scroll");
          return scrollY;
        });
        // Deliver the reader's actual scroll event before the router commits.
        await page.evaluate(() => new Promise(requestAnimationFrame));
      } finally {
        release();
      }
      await expect(notice).toBeHidden();
      await page.evaluate(() => new Promise(requestAnimationFrame));
      expect(await page.evaluate(() => scrollY)).toBe(y);
      if (visit === "reload") await page.reload();
      else {
        await page.getByRole("link", { name: "Calendar", exact: true }).click();
        await expect(page.getByRole("button", { name: "Month", exact: true })).toBeVisible();
        await page.goBack();
      }
      await expect(book).toBeAttached();
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(y);
    },
  );

test("a settled refresh keeps a new horizontal Watch swipe armed", async ({ page }) => {
  await openCollection(page, (db) => {
    db.exec(`INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
      SELECT tmdb_id*10+1,tmdb_id,1,1,'Train','2020-01-01' FROM show WHERE tmdb_id BETWEEN 75000 AND 75119`);
  });
  await page.getByLabel("Show status").selectOption("all");
  await page.getByRole("button", { name: "Spines" }).click();
  const volume = page.locator("[data-volume]").nth(64);
  const link = volume.getByRole("link");
  const cdp = await page.context().newCDPSession(page);
  const release = await delayNextRead(page);
  const notice = page.getByText("Checking for updates…");
  try {
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(notice).toBeVisible();
    await link.evaluate((el) => {
      el.scrollIntoView({ block: "center", behavior: "instant" });
    });
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const box = await link.boundingBox();
    if (!box) throw Error("Missing spine");
    for (const x of [71, 110, 201]) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: x === 71 ? "touchStart" : "touchMove",
        touchPoints: [{ x, y: box.y + box.height / 2, id: 1 }],
      });
    }
    await expect(volume).toHaveAttribute("data-armed", "");
    release();
    await expect(notice).toBeHidden();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible({
      timeout: 1800,
    });
    await expect(volume.getByRole("button", { name: /^Unwatch S01E01/ })).toBeEnabled();
  } finally {
    release();
    await cdp.detach();
  }
});
