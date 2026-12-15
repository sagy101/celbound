import { enableCatalogFixture } from "./library-fixture";
import { test, expect, type Page } from "@playwright/test";
import { deferred } from "../../src/tests/deferred";

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "wait" });
});

async function signIn(page: Page, configured = true) {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
  if (configured) await enableCatalogFixture(page);
}
const catalog = async (
  page: Page,
  result: string[] | { id: number; name: string; logo: null }[],
) => {
  await page.route("**/_serverFn/**", (route) => route.fulfill({ json: { result } }), { times: 1 });
};
test("Settings is private and Back returns to the chapter gear", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/settings");
  await expect(page.getByLabel("Passphrase")).toBeVisible();
  await signIn(page);
  const gear = page.getByRole("button", { name: "Settings", exact: true });
  await gear.focus();
  await page.keyboard.down("Enter");
  const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(sheet).toBeVisible();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(sheet.getByLabel("Viewing country")).toHaveValue("");
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(gear).toBeFocused();
  await page.goto("/settings");
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("unsaved edits need confirmation, saved region and subscription survive reload", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page);
  const gear = page.getByRole("button", { name: "Settings", exact: true });
  const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
  const country = sheet.getByLabel("Viewing country");
  const save = sheet.getByRole("button", { name: "Save changes" });
  const back = sheet.getByRole("button", { name: "Back" });
  const update = async () => {
    await gear.click();
    const retry = sheet.getByRole("button", { name: "Retry countries" });
    await expect(retry).toBeVisible();
    await catalog(page, ["IL", "JP", "US"]);
    await retry.click();
    await expect(country.locator('option[value="JP"]')).toHaveCount(1);
    await catalog(page, [
      { id: 8, name: "Netflix", logo: null },
      { id: 9, name: "Prime Video", logo: null },
    ]);
    await country.selectOption("JP");
    await sheet.getByLabel("Netflix").check();
  };
  await update();
  await back.click();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(sheet).toHaveCount(0);
  await update();
  await save.click();
  await expect(sheet.getByText("Changes saved.")).toBeVisible();
  await back.click();
  await expect(sheet).toHaveCount(0);
  await page.reload();
  await expect(gear).toBeVisible();
  await gear.click();
  await expect(country).toHaveValue("JP");
  await expect(sheet.getByRole("button", { name: "Retry services" })).toBeVisible();
  await catalog(page, [
    { id: 8, name: "Netflix", logo: null },
    { id: 9, name: "Prime Video", logo: null },
  ]);
  await sheet.getByRole("button", { name: "Retry services" }).click();
  await expect(sheet.getByLabel("Netflix")).toBeChecked();
  await sheet.getByLabel("Netflix").uncheck();
  await country.selectOption("");
  await save.click();
  await expect(sheet.getByText("Changes saved.")).toBeVisible();
});
test("a failed background refresh keeps the unsaved editor and retry", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
  const country = sheet.getByLabel("Viewing country");
  const retry = sheet.getByRole("button", { name: "Retry countries" });
  await expect(retry).toBeVisible();
  await catalog(page, ["JP", "US"]);
  await retry.click();
  await country.selectOption("JP");
  await expect(sheet.getByRole("button", { name: "Retry services" })).toBeVisible();
  await page.route("**/_serverFn/**", (route) => route.abort(), { times: 1 });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(sheet.getByText("Couldn’t refresh settings. Your edits are safe.")).toBeVisible();
  await expect(country).toHaveValue("JP");
  await sheet.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(sheet.getByText("Couldn’t refresh settings. Your edits are safe.")).toHaveCount(0);
  await expect(country).toHaveValue("JP");
  await expect(country).toBeFocused();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(country).toHaveValue("JP");
});

test("a deliberate location check keeps only a country and timestamp on the device", async ({
  context,
  page,
}) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 35.6762, longitude: 139.6503 });
  let transmitted = false;
  page.on("request", (request) => {
    if (/35\.6762|139\.6503/.test(request.url() + (request.postData() ?? ""))) transmitted = true;
  });
  await signIn(page);
  const gear = page.getByRole("button", { name: "Settings", exact: true });
  const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
  await gear.click();
  const detect = sheet.getByRole("button", { name: "Use my location" });
  await expect(detect).toBeVisible();
  await detect.click();
  await expect(sheet.getByRole("button", { name: "Refresh location" })).toBeVisible();
  await expect(sheet.getByText("Japan", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("celbound.device-country"))).toMatch(
    /^JP:\d+$/,
  );
  await page.reload();
  await expect(sheet.getByRole("button", { name: "Refresh location" })).toBeVisible();
  expect(transmitted).toBe(false);
});

test("a manual choice cancels a delayed location check even before Save", async ({
  context,
  page,
}) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 35.6762, longitude: 139.6503 });
  await signIn(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const country = page.getByLabel("Viewing country");
  const retry = page.getByRole("button", { name: "Retry countries" });
  await expect(retry).toBeVisible();
  await catalog(page, ["US"]);
  await retry.click();
  await expect(country.locator('option[value="US"]')).toHaveCount(1);

  // Hold the account check after the device has identified the country.
  const release = deferred<undefined>();
  await page.route(
    "**/_serverFn/**",
    async (route) => {
      await release.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const checking = page.waitForRequest("**/_serverFn/**");
  await page.getByRole("button", { name: "Use my location" }).click();
  const request = await checking;
  await country.selectOption("US");
  await expect(page.getByRole("button", { name: "Retry services" })).toBeVisible();
  const response = page.waitForResponse((r) => r.request() === request);
  release.resolve(undefined);
  await (await response).finished();
  await country.selectOption("");
  await expect(page.getByRole("button", { name: "Use my location" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("celbound.device-country"))).toBeNull();
});

test("denied refresh identifies the last known country and keeps a manual choice available", async ({
  context,
  page,
}) => {
  await context.grantPermissions([]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page);
  const previous = "JP:" + String(Date.now());
  await page.evaluate((value) => {
    localStorage.setItem("celbound.device-country", value);
  }, previous);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const refresh = page.getByRole("button", { name: "Refresh location" });
  await refresh.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/choose a country above/i)).toBeVisible();
  await expect(refresh).toBeFocused();
  await expect(page.getByText(/last known country.*Japan/i)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("celbound.device-country"))).toBe(previous);
  const retry = page.getByRole("button", { name: "Retry countries" });
  await expect(page.getByRole("button", { name: "Retry services" })).toBeVisible();
  await catalog(page, ["US"]);
  await retry.click();
  await catalog(page, [{ id: 44, name: "Night Train", logo: null }]);
  await page.getByLabel("Viewing country").selectOption("US");
  await expect(page.getByText(/choose a country above/i)).toHaveCount(0);
  await expect(page.getByLabel("Night Train")).toBeVisible();
});

test("only the signed-in reader can check Discover measurement", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("button", { name: "Retry countries" })).toBeVisible();
  const privacy = page.getByRole("button", { name: "Discover privacy" });
  await privacy.focus();
  const checking = page.waitForResponse("**/_serverFn/**");
  await page.keyboard.press("Enter");
  const response = await checking;
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect((await request.get(response.url(), { maxRedirects: 0 })).status()).toBe(401);
  const panel = page.getByRole("region", { name: "Discover privacy" });
  await expect(panel.getByText("Off", { exact: true })).toHaveCount(2);
  await expect(panel).toBeInViewport({ ratio: 1 });
  await expect(privacy).toBeInViewport({ ratio: 1 });
  await expect(privacy).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeFocused();
});

test("a first visit without a TMDB token explains setup and keeps privacy available", async ({
  page,
}) => {
  await signIn(page, false);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Settings" });
  await expect(sheet.getByText(/TMDB read token/)).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Retry countries" })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Use my location" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Discover privacy" }).click();
  await expect(sheet.getByText("Off", { exact: true })).toHaveCount(2);
});
