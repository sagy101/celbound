import { expect, test } from "@playwright/test";
import { clearCollection, openSpines } from "./library-fixture";

test.use({ viewport: { width: 360, height: 800 }, reducedMotion: "reduce" });
test.afterEach(clearCollection);

for (const viewport of [
  { width: 360, height: 800 },
  { width: 800, height: 360 },
  { width: 1080, height: 420 },
]) {
  test(
    "Retry stays above Undo after a saved Watch and lost refresh at " + String(viewport.width),
    async ({ page }) => {
      await page.setViewportSize(viewport);
      await openSpines(page);
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      const book = page.locator("[data-volume]").nth(100);
      const watch = book.getByRole("button", { name: /^Watch / });
      await watch.evaluate((el) => {
        el.scrollIntoView({ block: "center" });
      });
      let offline = true;
      await page.route("**/_serverFn/**", (request) => {
        if (offline && request.request().headers()["x-celbound-shelf"]) {
          offline = false;
          return request.abort("internetdisconnected");
        }
        return request.continue();
      });
      await watch.press("Enter");
      const retry = page.getByRole("button", { name: "Retry chapter" });
      await expect(retry).toBeFocused({ timeout: 2500 });
      const undo = page.getByRole("button", { name: "Undo", exact: true });
      await expect(undo).toBeInViewport();
      const reachable = () =>
        retry.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const receipt = document.querySelector(".undo-toast");
          return (
            !!receipt &&
            box.top >= 0 &&
            box.bottom <= receipt.getBoundingClientRect().top &&
            el.contains(
              document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
            )
          );
        });
      await expect.poll(reachable, { timeout: 1000 }).toBe(true);
      // Keep the reason for Retry readable even on the short landscape screen.
      await expect(
        page.getByText("Check your connection and try again.", { exact: true }),
      ).toBeInViewport({ ratio: 0.6 });
      if (viewport.width === 360) {
        const box = await retry.boundingBox();
        if (!box) throw Error("Missing retry");
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await expect(undo).toHaveCount(0, { timeout: 7000 });
        expect((await retry.boundingBox())?.y).toBeCloseTo(box.y, 0);
        await page.mouse.up();
      } else await retry.click();
      await expect(page.locator("[data-volume]")).toHaveCount(120);
    },
  );
}

test.describe("mobile chapter recovery", () => {
  test.use({ isMobile: true, hasTouch: true });

  test("keeps keyboard Retry above the receipt through rotation", async ({ page }) => {
    await openSpines(page);
    // Cache the chapter first so only its data is unavailable after disconnect.
    const search = page.getByRole("link", { name: "Search", exact: true });
    await search.press("Enter");
    await expect(page.getByRole("heading", { name: "Search", exact: true })).toBeVisible();
    await page.goBack();
    await page.getByRole("button", { name: "Spines", exact: true }).click();
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await page
      .getByRole("button", { name: /^Watch S01E02/ })
      .first()
      .press("Enter");
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await expect(undo).toBeInViewport();
    await page.context().setOffline(true);
    await search.press("Enter");
    await expect(page).toHaveURL(/\/search$/);
    const retry = page.getByRole("button", { name: "Retry chapter" });
    await expect(retry).toBeFocused();
    const clearance = () =>
      retry.evaluate((button) => {
        const box = button.getBoundingClientRect();
        const receipt = document.querySelector(".undo-toast");
        const style = getComputedStyle(button);
        const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        return receipt
          ? Math.min(box.top, receipt.getBoundingClientRect().top - box.bottom) - ring
          : -1;
      });
    await expect.poll(clearance, { timeout: 1000 }).toBeGreaterThanOrEqual(0);
    await page.setViewportSize({ width: 800, height: 360 });
    await expect.poll(clearance, { timeout: 1000 }).toBeGreaterThanOrEqual(0);
    await expect(retry).toBeFocused();
    await expect(undo).toBeInViewport();
    await expect(page.getByText("Check your connection and try again.")).toBeInViewport({
      ratio: 0.6,
    });
  });
});
