import { expect, test, type Locator } from "@playwright/test";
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

  test.beforeEach(async ({ page }) => {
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
    await expectClear(retry);
  });

  async function expectClear(retry: Locator) {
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
  }

  test("keeps keyboard Retry above the receipt through rotation", async ({ page }) => {
    const retry = page.getByRole("button", { name: "Retry chapter" });
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await page.setViewportSize({ width: 800, height: 360 });
    await expectClear(retry);
    await expect(retry).toBeFocused();
    await expect(undo).toBeInViewport();
    await expect(page.getByText("Check your connection and try again.")).toBeInViewport({
      ratio: 0.6,
    });
  });

  test("a stationary touch does not cancel keyboard recovery", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: 330, y: 75 }],
    });
    await page.setViewportSize({ width: 800, height: 360 });
    await expectClear(page.getByRole("button", { name: "Retry chapter" }));
    await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  });

  test("a touch that started outside Retry cannot activate it on rotation", async ({ page }) => {
    const retry = page.getByRole("button", { name: "Retry chapter" });
    const cdp = await page.context().newCDPSession(page);
    const point = { x: 216, y: 120 };
    const onRetry = () =>
      retry.evaluate((button, { x, y }) => button.contains(document.elementFromPoint(x, y)), point);
    expect(await onRetry()).toBe(false);
    let reads = 0;
    page.on("request", (request) => {
      if (request.url().includes("/_serverFn/")) reads++;
    });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await page.setViewportSize({ width: 800, height: 360 });
    await expectClear(retry);
    expect(await onRetry()).toBe(true);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.evaluate(() => new Promise(requestAnimationFrame));
    expect(reads).toBe(0);
    await expect(retry).toBeFocused();

    await page.context().setOffline(false);
    await page.touchscreen.tap(point.x, point.y);
    await expect(page.getByRole("searchbox")).toBeVisible();
    expect(reads).toBe(1);
  });

  for (const method of ["touch", "diagonal", "wheel"]) {
    test(`respects a ${method} pan immediately before rotation and follows Retry on re-entry`, async ({
      page,
    }) => {
      const retry = page.getByRole("button", { name: "Retry chapter" });
      const heading = page.getByRole("heading", { name: "Can’t load page" });
      const cdp = await page.context().newCDPSession(page);
      const before = await page.evaluate(() => window.scrollY);
      expect(before).toBeGreaterThan(80);
      if (method !== "wheel") {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x: 216, y: 75 }],
        });
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: method === "diagonal" ? 316 : 216, y: 160 }],
        });
      } else {
        await page.mouse.move(110, 75);
        await page.mouse.wheel(0, -80);
      }
      await page.setViewportSize({ width: 800, height: 360 });
      // Wait for receipt reflow while the finger is still down.
      const after = await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        return window.scrollY;
      });
      if (method !== "wheel")
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      expect(after).toBeLessThan(before);
      await expect(heading).toBeInViewport();
      await expect(retry).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(page.getByRole("link", { name: "Search", exact: true })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(retry).toBeFocused();
      await page.setViewportSize({ width: 360, height: 800 });
      // Deliver the portrait resize before turning back to landscape.
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await expectClear(retry);
      await page.setViewportSize({ width: 800, height: 360 });
      await expectClear(retry);
    });
  }
});
