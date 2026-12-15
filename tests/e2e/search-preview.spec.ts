import { enableCatalogFixture } from "./library-fixture";
import { expect, test, type Page, type Route } from "@playwright/test";
import { deferred } from "../../src/tests/deferred";

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "wait" });
});

test.beforeEach(async ({ page }) => {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  await page.setViewportSize({ width: 800, height: 360 });
  await enableCatalogFixture(page);
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("link", { name: "Search", exact: true }).click();
  const input = page.getByRole("searchbox");
  await expect(input).toBeFocused();
  const result = Array.from({ length: 23 }, (_, i) => ({
    name: "Rain station " + String(i + 1),
    tmdbId: 300 + i,
    inLibrary: false,
    firstAirDate: null,
    posterPath: null,
  }));
  await page.route("**/_serverFn/**Rain**", (route) => route.fulfill({ json: { result } }));
});

async function searchRain(page: Page) {
  await page.getByRole("searchbox").fill("Rain");
  await expect(page.getByRole("link", { name: "Rain station 14", exact: true })).toBeVisible();
}

test("opening Add from a scrolled Search preview keeps its heading and Back visible", async ({
  page,
}) => {
  await searchRain(page);
  const input = page.getByRole("searchbox");
  const name = "Rain station 14";
  const link = page.getByRole("link", { name, exact: true });
  await link.evaluate((el) => {
    el.scrollIntoView({ block: "center", behavior: "instant" });
  });
  const top = await page.evaluate(() => window.scrollY);
  expect(top).toBeGreaterThan(500);
  // An unavailable metadata provider must not block Add from the selected search hit.
  await page.route("**/_serverFn/**", (route) => route.abort(), { times: 1 });
  await link.click();
  await page.getByRole("dialog").getByRole("button", { name: "Add to library" }).click();
  await expect(page).toHaveURL(/\/search$/);
  const title = page.getByRole("heading", { name });
  const back = page.getByRole("button", { name: "Back to results" });
  await expect(title).toBeFocused();
  await expect(back).toBeInViewport({ ratio: 1 });
  await expect(title).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  const opener = page.getByRole("button", { name: "Add " + name });
  await expect(opener).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(top);
  await page.getByRole("button", { name: "Add Rain station 13" }).click();
  await expect(page.getByRole("heading", { name: "Rain station 13" })).toBeFocused();
  await page.route("**/_serverFn/**", (route) => route.abort(), { times: 1 });
  await page.goForward();
  await expect(page.getByRole("dialog", { name })).toBeVisible();
  await page.goBack();
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport({ ratio: 1 });
  await page.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByRole("button", { name: "Month", exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/search$/);
  await expect(input).toHaveValue("Rain");
  await expect(opener).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Skip to content preserves Add and Back reveals a rejected submission behind a preview", async ({
  page,
}) => {
  await searchRain(page);
  await page.getByRole("link", { name: "Skip to content" }).press("Enter");
  await expect(page).toHaveURL(/#content$/);
  const name = "Rain station 14";
  await page.route("**/_serverFn/**", (route) => route.abort(), { times: 1 });
  await page.getByRole("link", { name, exact: true }).click();
  await page.getByRole("dialog", { name }).getByRole("button", { name: "Add to library" }).click();
  await expect(page).toHaveURL(/\/search#content$/);
  await expect(page.getByRole("heading", { name })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Add " + name })).toBeFocused();
  // A rejected write can finish while browser Forward has another preview open.
  await page.getByRole("button", { name: "Add Rain station 13" }).click();
  const choice = page.getByRole("radio", { name: "Everything aired" });
  await choice.check();
  let fail!: () => void;
  const held = new Promise<void>((resolve) => {
    fail = resolve;
  });
  await page.route(
    "**/_serverFn/**",
    async (route) => {
      await held;
      await route.abort();
    },
    { times: 1 },
  );
  const submit = page.getByRole("button", { name: "Add to library" });
  const sent = page.waitForRequest((req) => req.method() === "POST");
  await submit.click();
  await sent;
  await page.route("**/_serverFn/**", (route) => route.abort(), { times: 1 });
  await page.goForward();
  await expect(page.getByRole("dialog", { name })).toBeVisible();
  fail();
  const error = page.getByText("Couldn’t add this show. Try adding it again.");
  await expect(error).toBeAttached();
  await page.goBack();
  await expect(choice).toBeChecked();
  await expect(submit).toBeFocused();
  await expect(submit).toBeInViewport({ ratio: 1 });
  await expect(error).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("searchbox")).toHaveValue("Rain");
});

// A tall landmark can extend below the fold. Check its visible edges and the next field.
function focusClearance(el: Element) {
  const box = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  if (style.outlineStyle === "none") return -1;
  const extent = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
  return Math.min(box.left, box.top, innerWidth - box.right) - extent;
}

for (const when of ["before", "after"]) {
  test(
    "Search keeps a query typed " + when + " Skip to content only on its own visit",
    async ({ page }) => {
      const input = page.getByRole("searchbox");
      const skip = page.getByRole("link", { name: "Skip to content" });
      const length = () => page.evaluate(() => history.length);
      if (when === "before") await searchRain(page);
      const initial = await length();
      for (let i = 0; i < 2; i++) {
        await skip.press("Enter");
        await expect(page).toHaveURL(/\/search#content$/);
        await expect(page.getByRole("main")).toBeFocused();
        expect(await length()).toBe(initial + 1);
      }
      await expect
        .poll(() => page.getByRole("main").evaluate(focusClearance))
        .toBeGreaterThanOrEqual(0);
      await page.keyboard.press("Tab");
      await expect(input).toBeFocused();
      await expect
        .poll(() => page.locator(".search-field").evaluate(focusClearance))
        .toBeGreaterThanOrEqual(0);
      if (when === "after") await searchRain(page);
      await expect(input).toHaveValue("Rain");
      expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain("Rain");

      await page.getByRole("link", { name: "Calendar", exact: true }).click();
      await expect(page.getByRole("button", { name: "Month", exact: true })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(/\/search#content$/);
      await expect(input).toHaveValue("Rain");
      await expect(page.getByRole("link", { name: "Rain station 14", exact: true })).toBeVisible();

      await page.goForward();
      await expect(page).toHaveURL(/\/calendar$/);
      await page.getByRole("link", { name: "Search", exact: true }).click();
      await expect(page).toHaveURL(/\/search$/);
      await expect(input).toBeFocused();
      await expect(input).toHaveValue("");
    },
  );
}
test("Where to watch returns from country setup to the same open story", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await searchRain(page);
  const opener = page.getByRole("link", { name: "Rain station 14", exact: true });
  await page.route(
    "**/_serverFn/**",
    (route) =>
      route.fulfill({
        json: {
          result: {
            title: "Rain station 14",
            original: "",
            overview: "A late arrival.",
            status: "Ended",
            episodes: 12,
            seasons: 1,
            genres: ["Drama"],
            inLibrary: false,
            seriesTrailer: "https://www.youtube.com/watch?v=DemoVideo00",
          },
        },
      }),
    { times: 1 },
  );
  await page.route("https://www.youtube-nocookie.com/**", (route) =>
    route.fulfill({ body: "<html></html>" }),
  );
  await opener.click();
  const story = page.getByRole("dialog");
  const listings = story.getByRole("button", { name: /Where to watch/ });
  await listings.click();
  const shortcut = page.getByRole("button", { name: "Open Settings" });
  const origin = page.url();
  await shortcut.click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  await expect(page.locator("dialog[open]")).toHaveCount(3);
  await settings.getByRole("button", { name: "Back" }).click();
  await expect(
    page.locator("dialog[open]").last().getByRole("button", { name: "Close", exact: true }),
  ).toBeFocused();
  await expect(page).toHaveURL(origin);
  await page.keyboard.press("Escape");
  await expect(listings).toBeFocused();
  await story.getByRole("button", { name: "Play trailer" }).click();
  await expect(story.locator("iframe")).toHaveCount(1);
  await page.goForward();
  await expect(settings).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await page.goBack();
  await expect(settings).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await expect(page.getByRole("searchbox")).toHaveValue("Rain");
});

test("a confirmed Add under Settings stays with the original Search visit", async ({ page }) => {
  await searchRain(page);
  const name = "Rain station 13";
  await page.getByRole("button", { name: "Add " + name }).click();
  await page.getByRole("radio", { name: "Everything aired" }).check();
  const sent = page.waitForRequest((req) => req.method() === "POST");
  let finish!: () => void;
  const completed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route(
    "**/_serverFn/**",
    async (route) => {
      await completed;
      await route.fulfill({ json: { result: { name, inserted: true } } });
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Add to library" }).click();
  await sent;
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(sheet).toBeVisible();
  finish();
  const receipt = page.getByText("added to your library");
  await expect(receipt).toBeAttached();
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(receipt).toBeVisible();
  await expect(page).toHaveURL(/\/search$/);
  await page.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(receipt).toHaveCount(0);
});

test.describe("Search preview presses", () => {
  test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

  for (const reducedMotion of ["reduce", "no-preference"] as const) {
    test("keeps press feedback on the result with " + reducedMotion, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await page.setViewportSize({ width: 360, height: 800 });
      const image = deferred<Route>();
      await page.route("https://image.tmdb.org/**", (route) => {
        image.resolve(route);
      });
      const name = "Lantern";
      const hit = {
        name,
        tmdbId: 1,
        posterPath: "/held.jpg",
        firstAirDate: null,
        inLibrary: false,
      };
      await page.route("**/_serverFn/**Lantern**", (route) =>
        route.fulfill({ json: { result: [hit] } }),
      );
      await page.getByRole("searchbox").fill(name);
      const link = page.getByRole("link", { name, exact: true });
      await expect(link).toBeVisible();
      await page.keyboard.press("Tab");
      await expect(link).toBeFocused();
      expect(await link.evaluate(focusClearance)).toBeGreaterThanOrEqual(0);
      // Native tap tint can survive the result and cover Add in the newly opened story.
      await expect
        .soft(link)
        .toHaveCSS("-webkit-tap-highlight-color", "rgba(0, 0, 0, 0)", { timeout: 300 });
      const poster = link.locator(".search-poster");
      const point = await poster.evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      });
      const session = await page.context().newCDPSession(page);
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      await expect(poster).not.toHaveCSS("outline-style", "none", { timeout: 800 });
      // The image can disappear mid-press. Cancelling must still clear the frame.
      await (await image.promise).abort();
      await expect(link.locator("img")).toHaveCount(0);
      await session.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
      await expect(poster).toHaveCSS("outline-style", "none", { timeout: 1000 });
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });
  }
});
