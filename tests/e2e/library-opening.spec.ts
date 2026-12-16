import { expect, test } from "@playwright/test";
import { clearCollection, collection, openCollection } from "./library-fixture";

test.afterEach(clearCollection);

test("fresh Library opens on Watching while Back keeps an explicit All anime choice", async ({
  page,
}) => {
  await openCollection(page, (db) => {
    db.exec(`INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
      (750011,75001,1,1,'Arrival','2020-01-01'),(750012,75001,1,2,'Departure','2020-01-02');
      INSERT INTO watch_state VALUES(750011,1,'2020-01-02','manual')`);
  });
  const status = page.getByLabel("Show status");
  const planned = page.getByRole("heading", { name: "Winter volume 000", exact: true });
  const watching = page.getByRole("heading", { name: "Winter volume 001", exact: true });
  await page.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Month", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(status).toHaveValue("watching");
  await expect(watching).toBeVisible();
  await expect(planned).toHaveCount(0);
  await status.selectOption("all");
  await planned.click();
  await expect(page).toHaveURL(/\/show\/75000$/);
  await page.goBack();
  await expect(status).toHaveValue("all");
  await expect(planned).toBeVisible();
  await page.reload();
  await expect(status).toHaveValue("watching");
  await expect(watching).toBeVisible();
});

test("revalidates an unchanged shelf without downloading every card again", async ({ page }) => {
  await openCollection(page);
  const card = page.getByRole("heading", { name: "Winter volume 006", exact: true });
  await expect(card).toBeVisible();
  async function returnToLibrary() {
    await page.getByRole("link", { name: "Calendar", exact: true }).click();
    await expect(page.getByRole("button", { name: "Month", exact: true })).toBeVisible();
    const read = page.waitForResponse(
      (response) =>
        response.url().includes("/_serverFn/") &&
        /^[0-9a-f]{64}$/.test(response.request().headers()["x-celbound-shelf"] ?? ""),
    );
    await page.getByRole("link", { name: "Library", exact: true }).click();
    await expect(page.getByLabel("Filter by title")).toBeVisible();
    const response = await read;
    expect(response.ok()).toBe(true);
    expect(response.headers()["cache-control"]).toContain("no-store");
    return response.text();
  }
  const same = await returnToLibrary();
  await expect(card).toBeVisible();
  expect(same.includes("Winter volume 006")).toBe(false);
  // A catalog correction can change a single label without an activity timestamp.
  const db = collection();
  try {
    db.prepare("UPDATE show SET name='Revised volume' WHERE tmdb_id=75006").run();
  } finally {
    db.close();
  }
  expect(await returnToLibrary()).toContain("Revised volume");
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Revised volume", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Revised volume", exact: true })).toBeVisible();
});

test("a live Library announces a changed shelf on resume", async ({ page }) => {
  await openCollection(page);
  const db = collection();
  try {
    db.prepare("UPDATE show SET name='Winter volume corrected' WHERE tmdb_id=75006").run();
  } finally {
    db.close();
  }
  const resume = () =>
    page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
  await resume();
  await expect(
    page.getByRole("heading", { name: "Winter volume corrected", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Issue updated", { exact: true })).toBeVisible({ timeout: 1500 });
});

test("Library keeps the original list for previously installed clients", async ({ page }) => {
  await openCollection(page);
  await page.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Month", exact: true })).toBeVisible();
  await page.route("**/_serverFn/**", (route) => {
    const headers = route.request().headers();
    delete headers["x-celbound-shelf"];
    return route.continue({ headers });
  });
  const response = page.waitForResponse(
    (r) => r.url().includes("/_serverFn/") && r.request().method() === "GET",
  );
  await page.getByRole("link", { name: "Library", exact: true }).click();
  const payload = await (await response).text();
  expect(payload).toContain("Winter volume 006");
  expect(payload.includes('"revision"')).toBe(false);
  await expect(page.getByRole("heading", { name: "Winter volume 006", exact: true })).toBeVisible();
});

test.describe("Library on the reference phone", () => {
  test.use({
    viewport: { width: 360, height: 800 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });

  test("an opening shelf prepares the next covers and restores a deep scroll without a selection", async ({
    page,
  }) => {
    await page.route("https://image.tmdb.org/**", (route) =>
      route.fulfill({ path: "src/features/motion-lab/art/earthrise.jpg" }),
    );
    await openCollection(page, (db) => {
      db.exec(
        "UPDATE show SET poster_path='/cover-' || tmdb_id || '.jpg' WHERE tmdb_id BETWEEN 75000 AND 75119",
      );
    });
    // One swipe ahead. Decoding or focusing the cover would itself force a load.
    const nextCover = page.locator('a[href="/show/75006"] img');
    expect(await nextCover.evaluate((el) => el.getBoundingClientRect().top > innerHeight)).toBe(
      true,
    );
    await expect
      .poll(() => nextCover.evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0);
    await page.getByRole("link", { name: "Calendar", exact: true }).tap();
    await expect(page.getByRole("button", { name: "Month", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Library", exact: true }).tap();
    const last = page.locator('a[href="/show/75119"]');
    await expect(last).toBeAttached();
    await last.evaluate((el) => {
      el.scrollIntoView({ behavior: "instant" });
    });
    const position = () => page.evaluate(() => window.scrollY);
    const before = await position();
    expect(before).toBeGreaterThan(10000);
    await page.getByRole("link", { name: "Calendar", exact: true }).tap();
    await expect(page.getByRole("button", { name: "Month", exact: true })).toBeVisible();
    await page.goBack();
    await expect(last).toBeInViewport();
    await expect.poll(async () => Math.abs((await position()) - before)).toBeLessThanOrEqual(1);
  });

  test("Back preserves a deep bookmark and wrapped progress at double text size", async ({
    page,
  }) => {
    const title = "Winter volume 097 · A Journey Beyond Dawn";
    await page.route("https://image.tmdb.org/**", (route) =>
      route.request().url().endsWith("/earthrise.jpg")
        ? route.fulfill({ path: "src/features/motion-lab/art/earthrise.jpg" })
        : route.fulfill({ status: 404 }),
    );
    await openCollection(page, (db) => {
      db.exec("UPDATE show SET poster_path='/missing.jpg' WHERE tmdb_id=75096");
      db.prepare("UPDATE show SET name=?, poster_path='/earthrise.jpg' WHERE tmdb_id=75097").run(
        title,
      );
    });
    await page.addStyleTag({ content: "html { font-size: 200%; }" });
    await page.evaluate(() => document.fonts.ready);
    const row = page.locator('[data-volume="75097"]');
    const book = row.getByRole("link");
    const neighbor = page.locator('a[href="/show/75096"]');
    const height = () => row.evaluate((el) => el.getBoundingClientRect().height);
    const decodeCover = () =>
      book.locator("img").evaluate((image: HTMLImageElement) => image.decode());
    // The shelf must reserve the full wrapped caption even far outside the viewport.
    const reserved = await height();
    await neighbor.focus();
    await page.keyboard.press("Tab");
    await expect(book).toBeFocused();
    await decodeCover();
    await expect(neighbor.getByText("Wv", { exact: true })).toBeVisible();
    const progress = book.getByRole("progressbar", { name: title + " progress" });
    await expect(progress).toHaveAttribute("aria-valuetext", "0 of 0 aired episodes watched");
    expect(await progress.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(
      1,
    );
    expect(Math.abs((await height()) - reserved)).toBeLessThanOrEqual(1);
    const heading = book.getByRole("heading", { name: title, exact: true });
    const position = () =>
      heading.evaluate((el) => {
        const { top, bottom, x, width } = el.getBoundingClientRect();
        return {
          scroll: window.scrollY,
          top,
          readable: [top + 1, bottom - 1].every((y) =>
            el.contains(document.elementFromPoint(x + width / 2, y)),
          ),
        };
      });
    const before = await position();
    expect(before.scroll).toBeGreaterThan(10000);
    expect(before.readable).toBe(true);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: title, level: 2 })).toBeVisible();
    await page.goBack();
    await expect(book).toBeFocused();
    await expect(book).toHaveAttribute("aria-current", "location");
    await expect(page.getByRole("link", { name: "Resume at " + title })).toBeAttached();
    await decodeCover();
    const after = await position();
    expect(after.readable).toBe(true);
    expect(Math.abs(after.scroll - before.scroll)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(1);
  });
});
