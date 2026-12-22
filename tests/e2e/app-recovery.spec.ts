import { expect, test, type Page } from "@playwright/test";
import { testPassphrase, unlockHome } from "./app-fixture";

test("a failed chapter read keeps navigation and can be retried after reconnecting", async ({
  page,
}) => {
  const pass = testPassphrase();
  await page.setViewportSize({ width: 360, height: 800 });
  await unlockHome(page, pass);
  await expect(page.locator(".key-guide:enabled")).toBeAttached();
  const library = page.getByRole("link", { name: "Library", exact: true });
  const discover = page.getByRole("link", { name: "Discover", exact: true });
  await library.click();
  await expect(page).toHaveURL(/\/library$/);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  const expectHeadingFits = async () => {
    const heading = page.getByRole("heading", { level: 2 }).first();
    const spill = await heading.evaluate(
      (el) =>
        el.getBoundingClientRect().right - (el.parentElement?.getBoundingClientRect().right ?? 0),
    );
    expect.soft(spill).toBeLessThanOrEqual(0);
  };
  const disconnected = async () => {
    await page.context().setOffline(true);
    await discover.click();
    await expect(page.getByRole("button", { name: "Retry chapter" })).toBeVisible({
      timeout: 2000,
    });
    await expect(library).toBeVisible();
    await expectHeadingFits();
    await expect(page.getByText("Show Error")).toHaveCount(0);
  };
  await disconnected();
  await page.context().setOffline(false);
  const responses = [
    { revision: "after-offline", spotlight: null },
    "failed",
    {
      season: "Spring",
      nextSeason: "Summer",
      sequels: [],
      picks: [],
      upcoming: [],
      catalogConfigured: false,
    },
    [],
  ];
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/_serverFn/**", async (route) => {
    await held;
    const result = responses.shift();
    if (result === "failed") return route.abort("internetdisconnected");
    return result ? route.fulfill({ json: { result } }) : route.continue();
  });
  await page.getByRole("button", { name: "Retry chapter" }).press("Enter");
  await expect(page.getByRole("button", { name: "Retrying…" })).toBeDisabled({ timeout: 1500 });
  release();
  const retry = page.getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeVisible();
  await expectHeadingFits();
  await retry.click();
  await expect(page.getByText("No earlier matches found.")).toBeVisible();
  await library.click();
  await expect(page).toHaveURL(/\/library$/);
  await disconnected();
  await page.context().setOffline(false);
  let resume!: () => void;
  const searching = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route(
    "**/_serverFn/**",
    async (route) => {
      await searching;
      return route.continue();
    },
    { times: 1 },
  );
  await page.getByRole("link", { name: "Search", exact: true }).click();
  try {
    await expect(page.getByText(/Opening Search/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry chapter" })).toBeVisible({ timeout: 800 });
  } finally {
    resume();
  }
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.getByRole("button", { name: "Retry chapter" })).toHaveCount(0);
});

for (const extension of ["css", "js"]) {
  test(
    "a missing chapter " + extension + " offers a full reload only on request",
    async ({ page }) => {
      const pass = testPassphrase();
      await page.setViewportSize({ width: 360, height: 800 });
      await unlockHome(page, pass);
      await expect(page.locator(".key-guide:enabled")).toBeAttached();
      const documents: string[] = [];
      page.on("request", (request) => {
        if (request.isNavigationRequest()) documents.push(new URL(request.url()).pathname);
      });
      // The module preload and the eventual import can request the same file.
      const asset = "**/assets/search-*." + extension;
      await page.route(asset, (route) => route.fulfill({ status: 404, body: "Old build removed" }));
      await page.getByRole("link", { name: "Search", exact: true }).press("Enter");
      const reload = page.getByRole("button", { name: "Reload app" });
      await expect(reload).toBeVisible({ timeout: 1800 });
      await expect(page.getByRole("link", { name: "Search", exact: true })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(reload).toBeFocused();
      await expect(page.getByRole("link", { name: "Library", exact: true })).toBeVisible();
      expect(documents).toEqual([]);
      await page.unroute(asset);
      await reload.press("Enter");
      await expect(page.getByRole("searchbox")).toBeVisible();
      expect(documents).toEqual(["/search"]);
    },
  );
}

test.describe("mobile chapter reload", () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 360, height: 800 } });

  async function holdRecoveryFont(page: Page) {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/assets/zen-kaku-gothic-new-latin-700-*.woff2", async (route) => {
      await held;
      await route.continue();
    });
    return release;
  }

  async function checkRotation(page: Page, delayFont: boolean) {
    await unlockHome(page, testPassphrase());
    await expect(page.locator(".key-guide:enabled")).toBeAttached();
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await page.route("**/assets/search-*.css", (route) =>
      route.fulfill({ status: 404, body: "Old build removed" }),
    );
    const search = page.getByRole("link", { name: "Search", exact: true });
    const releaseFont = delayFont ? await holdRecoveryFont(page) : undefined;
    await search.press("Enter");
    const reload = page.getByRole("button", { name: "Reload app" });
    await expect(reload).toBeVisible();
    await expect(search).toBeFocused();
    const clearance = () =>
      reload.evaluate((button) => {
        const box = button.getBoundingClientRect();
        const style = getComputedStyle(button);
        const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        const dock = document.querySelector(".mast");
        return dock && button.matches(":focus-visible")
          ? Math.min(box.top, dock.getBoundingClientRect().top - box.bottom) - ring
          : -1;
      });
    await page.keyboard.press("Tab");
    if (releaseFont) {
      // Separate native Tab scrolling from the font correction. Let both scroll
      // events reach the page in portrait before rotating.
      const before = await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        return { status: document.fonts.status, top: window.scrollY };
      });
      releaseFont();
      expect(before.status).toBe("loading");
      const after = await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(requestAnimationFrame);
        return window.scrollY;
      });
      expect(after).toBeGreaterThan(before.top);
    }
    await expect.poll(clearance, { timeout: 1000 }).toBeGreaterThanOrEqual(0);
    await page.setViewportSize({ width: 800, height: 360 });
    await expect.poll(clearance, { timeout: 1000 }).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Home");
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await page.setViewportSize({ width: 800, height: 360 });
    await page.evaluate(() => new Promise(requestAnimationFrame));
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(reload).toBeFocused();
  }

  test("Tab to Reload app keeps its focus ring visible through rotation at double text", ({
    page,
  }) => checkRotation(page, false));

  test("Tab to Reload app at double text survives rotation after a late font scroll", ({ page }) =>
    checkRotation(page, true));
});
