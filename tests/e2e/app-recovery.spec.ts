import { expect, test } from "@playwright/test";

test("a failed chapter read keeps navigation and can be retried after reconnecting", async ({
  page,
}) => {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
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
      const pass = process.env.E2E_OWNER_PASSPHRASE;
      if (!pass) throw Error("Requires isolated browser test");
      await page.setViewportSize({ width: 360, height: 800 });
      await page.goto("/");
      await page.getByLabel("Passphrase").fill(pass);
      await page.getByRole("button", { name: "Unlock" }).click();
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
