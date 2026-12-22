import { drainPageRoutes, enableCatalogFixture } from "./library-fixture";
import { test, expect, type Page } from "@playwright/test";
import { countryRows, detectCountry } from "./device-country";
import { deferred } from "../../src/tests/deferred";

test.afterEach(drainPageRoutes);

async function unlock(page: Page) {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
}
async function signIn(page: Page, configured = true) {
  await page.goto("/");
  await unlock(page);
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
  await sheet.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("Settings shows the loaded version on chapter navigation and direct visits", async ({
  page,
}) => {
  const expected = "Loaded version e2e-runtime.17";
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (/hydrat|Minified React error/i.test(message.text())) errors.push(message.text());
  });
  const health: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/health") health.push(request.url());
  });
  await signIn(page, false);
  const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
  const checkVersion = async () => {
    await expect(sheet.getByRole("button", { name: "Discover privacy" })).toBeVisible();
    await expect(sheet.getByText(expected, { exact: true })).toBeVisible();
  };

  const loaded = await page.evaluate(() => performance.timeOrigin);
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page).toHaveURL(/\/library$/);
  await page.getByRole("button", { name: "Settings", exact: true }).press("Enter");
  await checkVersion();
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(loaded);

  const response = await page.goto("/settings");
  if (!response?.ok()) throw Error("Expected a Settings document");
  // Inspect the original dialog markup separately from the hydrated sheet.
  const lines = await page.evaluate(
    (html) => {
      const doc = new DOMParser().parseFromString(html, "text/html");
      return Array.from(doc.querySelectorAll("dialog *"), (el) => el.textContent);
    },
    await response.text(),
  );
  expect(lines).toContain(expected);
  await checkVersion();
  expect(health).toEqual([]);
  expect(errors).toEqual([]);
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
  const back = sheet.getByRole("button", { name: "Back", exact: true });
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
  expect(await countryRows(page)).toEqual([{ country: "JP", saved: expect.any(Number) }]);
  expect(
    await page.evaluate(() => localStorage.getItem("celbound.device-country.pending")),
  ).toBeNull();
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
  await expect.poll(() => countryRows(page)).toEqual([]);
});

test("denied refresh identifies the last known country and keeps a manual choice available", async ({
  context,
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page);
  const previous = await detectCountry(page);
  await context.clearPermissions();
  await context.grantPermissions([]);
  const refresh = page.getByRole("button", { name: "Refresh location" });
  await refresh.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/choose a country above/i)).toBeVisible();
  await expect(refresh).toBeFocused();
  await expect(page.getByText(/last known country.*Japan/i)).toBeVisible();
  await expect.poll(() => countryRows(page)).toEqual(previous);
  expect(
    await page.evaluate(() => localStorage.getItem("celbound.device-country.pending")),
  ).toBeNull();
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

test("country session survives reopening but ends with unauthenticated navigation", async ({
  page,
  context,
}) => {
  await signIn(page);
  const saved = await detectCountry(page);
  await page.evaluate(() => {
    localStorage.setItem("other", "retained");
  });
  const other = await context.newPage();
  await enableCatalogFixture(other);
  await other.goto("/settings");
  await expect(other.getByRole("button", { name: "Refresh location" })).toBeVisible();
  await page.goto("/login");
  expect(await countryRows(page)).toEqual(saved);
  await context.clearCookies();
  await page.goto("/settings");
  await expect(page.getByLabel("Passphrase")).toBeVisible();
  await expect.poll(() => countryRows(page)).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("other"))).toBe("retained");
  await expect(other.getByRole("button", { name: "Use my location" })).toBeVisible();
  await signIn(page);
  await page.goto("/settings");
  await expect(page.getByRole("button", { name: "Use my location" })).toBeVisible();
});

for (const action of ["signs back in", "loses access offline"]) {
  test(
    "country session drops a late location reply when another tab " + action,
    async ({ page, context }) => {
      await context.addInitScript(() => {
        Reflect.deleteProperty(window, "BroadcastChannel");
      });
      await context.grantPermissions(["geolocation"]);
      await context.setGeolocation({ latitude: 35.6762, longitude: 139.6503 });
      await signIn(page);
      const other = await context.newPage();
      await other.goto("/");
      await expect(other.getByRole("button", { name: /Shortcuts/ })).toBeEnabled();
      await page.goto("/settings");
      await expect(page.getByRole("button", { name: "Retry countries" })).toBeVisible();
      // Hold an approved account read so a later cookie change cannot turn it into a 401.
      // No follow-up catalog request can rescue a stale write with another 401.
      await page.route("**/_serverFn/**", (route) => route.fulfill({ status: 503 }));
      const checked = deferred<undefined>();
      const release = deferred<undefined>();
      await page.route(
        "**/_serverFn/**",
        async (route) => {
          const response = await route.fetch();
          checked.resolve(undefined);
          await release.promise;
          await route.fulfill({ response });
        },
        { times: 1 },
      );
      await page.getByRole("button", { name: "Use my location" }).click();
      await checked.promise;
      try {
        await context.clearCookies();
        if (action === "signs back in") await signIn(other);
        else {
          await other.route("**/login", (route) => route.fulfill({ status: 503, body: "Offline" }));
          await other.getByRole("link", { name: "Library", exact: true }).click();
          await expect(other.getByText("Offline")).toBeVisible();
        }
      } finally {
        release.resolve(undefined);
      }
      await expect(page.getByRole("button", { name: "Locating…" })).toHaveCount(0);
      await expect.poll(() => countryRows(page)).toEqual([]);
    },
  );
}

test("country session rejects the first prompt if the session ended before permission", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 35.6762, longitude: 139.6503 });
  await signIn(page);
  await page.goto("/settings");
  await expect(page.getByRole("button", { name: "Retry countries" })).toBeVisible();
  await page.evaluate(() => {
    const geolocation = navigator.geolocation;
    const locate = geolocation.getCurrentPosition.bind(geolocation);
    geolocation.getCurrentPosition = (...args) => {
      window.addEventListener(
        "allow-location",
        () => {
          locate(...args);
        },
        { once: true },
      );
    };
  });
  await page.getByRole("button", { name: "Use my location" }).click();
  await expect(page.getByRole("button", { name: "Locating…" })).toBeVisible();
  await context.clearCookies();
  await signIn(await context.newPage());
  await page.evaluate(() => window.dispatchEvent(new Event("allow-location")));
  await expect(page.getByRole("button", { name: "Locating…" })).toHaveCount(0);
  await expect.poll(() => countryRows(page)).toEqual([]);
  expect(
    await page.evaluate(() => localStorage.getItem("celbound.device-country.pending")),
  ).toBeNull();
});

for (const session of ["ended", "still valid"]) {
  test(
    "country session resets when submitting an open login form, session " + session,
    async ({ page, context }) => {
      await signIn(page);
      const saved = await detectCountry(page);
      await page.evaluate(() => {
        localStorage.setItem("other", "retained");
      });
      await page.goto("/login");
      await page.getByRole("button", { name: "Unlock" }).click();
      expect(await countryRows(page)).toEqual(saved);
      if (session === "ended") await context.clearCookies();
      await unlock(page);
      await expect.poll(() => countryRows(page)).toEqual([]);
      expect(
        await page.evaluate(() => localStorage.getItem("celbound.device-country.pending")),
      ).toBeNull();
      expect(await page.evaluate(() => localStorage.getItem("other"))).toBe("retained");
    },
  );
}

test("country session storage denial leaves login and manual selection usable", async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", {
      get() {
        throw new DOMException("Unavailable", "SecurityError");
      },
    });
  });
  await signIn(page);
  await page.goto("/settings");
  const retry = page.getByRole("button", { name: "Retry countries" });
  await expect(retry).toBeVisible();
  await catalog(page, ["US"]);
  await retry.click();
  const manual = page.getByLabel("Viewing country");
  await manual.selectOption("US");
  await expect(manual).toHaveValue("US");
});

test("country session cannot reuse an old detection when login storage was denied", async ({
  page,
  context,
}) => {
  await signIn(page);
  await detectCountry(page);
  await context.clearCookies();
  await page.addInitScript(() => {
    if (location.pathname === "/login") {
      Object.defineProperty(window, "indexedDB", {
        get() {
          throw new DOMException("Unavailable", "SecurityError");
        },
      });
    }
  });
  await signIn(page);
  await page.goto("/settings");
  await expect(page.getByRole("button", { name: "Use my location" })).toBeVisible();
  await expect.poll(() => countryRows(page)).toEqual([]);
  await detectCountry(page);
  await page.reload();
  await expect(page.getByRole("button", { name: "Refresh location" })).toBeVisible();
});

function stallCountryOpen() {
  Object.defineProperty(indexedDB, "open", { value: () => new EventTarget() });
}
test("country session stalled storage cannot block Unlock", async ({ page }) => {
  await page.addInitScript(stallCountryOpen);
  await signIn(page);
  await expect(page.getByRole("button", { name: /Shortcuts/ })).toBeEnabled();
});
test("country session stalled storage cannot keep a rejected document visible", async ({
  page,
  context,
}) => {
  await signIn(page);
  await expect(page.getByRole("button", { name: /Shortcuts/ })).toBeEnabled();
  await page.evaluate(stallCountryOpen);
  await context.clearCookies();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page.getByLabel("Passphrase")).toBeVisible({ timeout: 2500 });
});
