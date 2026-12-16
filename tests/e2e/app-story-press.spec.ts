import { expectZoomPan } from "./zoom-pan";
import { expect, test } from "@playwright/test";

test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  reducedMotion: "reduce",
});

const issue = {
  catalogConfigured: true,
  season: "Fall 2026",
  nextSeason: "Winter 2027",
  sequels: [],
  upcoming: [],
  picks: ["Paper boat", "Night crossing", "Solar street", "Midnight"].map((title, i) => ({
    id: 11 + i,
    tmdbId: 61 + i,
    title,
    poster: null,
    banner: null,
    trailer: null,
    genres: ["Adventure"],
    services: [],
    premiere: "1 Jan 2027",
    score: 87,
    why: "Your library favours Adventure",
    wildcard: false,
    inLibrary: false,
  })),
};

for (const [exit, held, exposed] of [
  ["Back", "button.story-next", ".discover-add"],
  ["Escape", ".story-header > button", ".discover-dismiss"],
] as const) {
  test(exit + " during a story press cannot activate the card underneath", async ({ page }) => {
    const pass = process.env.E2E_OWNER_PASSPHRASE;
    if (!pass) throw Error("Requires isolated browser test");
    await page.goto("/");
    await page.getByLabel("Passphrase").fill(pass);
    await page.getByRole("button", { name: "Unlock" }).tap();
    await page.locator(".key-guide:enabled").waitFor({ state: "attached" });
    const details = {
      title: "Night crossing",
      overview: "A traveller catches the last train.",
      genres: ["Adventure"],
      status: "Returning Series",
      seasons: 1,
      episodes: 12,
      inLibrary: false,
    };
    const responses = [{ revision: "story", spotlight: null }, issue, [], details];
    let writes = 0;
    await page.route("**/_serverFn/**", (route) => {
      if (route.request().method() === "POST") {
        writes++;
        return route.fulfill({ json: { result: { inserted: true } } });
      }
      const result = responses.shift();
      return result ? route.fulfill({ json: { result } }) : route.abort();
    });
    await page.getByRole("link", { name: "Discover", exact: true }).tap();
    const opener = page.locator("#pick-12");
    await opener.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await opener.evaluate((el) => {
      el.scrollIntoView({ block: "center", behavior: "instant" });
    });
    await opener.tap();
    const button = page.locator(held);
    await page.getByText(details.overview, { exact: true }).waitFor();
    const point = await button.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    });
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    if (exit === "Back") await page.goBack();
    else await page.keyboard.press("Escape");
    await page.locator(".story").waitFor({ state: "detached" });
    const action = page.locator(exposed).first();
    // Prove that a compatibility click at the release point would hit this action.
    expect(
      await action.evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), point),
    ).toBe(true);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    expect(await action.evaluate((el) => document.activeElement === el)).toBe(false);
    expect(writes).toBe(0);
    await page.touchscreen.tap(point.x, point.y);
    await expect.poll(() => writes).toBe(1);
  });
}

for (const reducedMotion of ["reduce", "no-preference"] as const) {
  test(
    "pinching the Discover volume zooms without opening it · " + reducedMotion,
    async ({ page }) => {
      const pass = process.env.E2E_OWNER_PASSPHRASE;
      if (!pass) throw Error("Requires isolated browser test");
      await page.setViewportSize({ width: 360, height: 800 });
      await page.emulateMedia({ reducedMotion });
      await page.route("**/*", (route) =>
        new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort(),
      );
      await page.goto("/");
      await page.getByLabel("Passphrase").fill(pass);
      await page.getByRole("button", { name: "Unlock" }).tap();
      await page.locator(".key-guide:enabled").waitFor({ state: "attached" });
      const picks = issue.picks.map((card) => ({ ...card, poster: "/issue-cat.webp" }));
      const responses = [{ revision: "zoom", spotlight: null }, { ...issue, picks }, []];
      let writes = 0;
      await page.route("**/_serverFn/**", (route) => {
        if (route.request().method() === "POST") writes++;
        const result = responses.shift();
        return result ? route.fulfill({ json: { result } }) : route.abort();
      });
      await page.getByRole("link", { name: "Discover", exact: true }).tap();
      const volume = page.getByRole("link", { name: "Open story · Celbound Paper boat" });
      await expect(volume).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const { x, y } = await volume.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      });
      const session = await page.context().newCDPSession(page);
      // Mobile Chromium can defer :active until release. The cover must respond to
      // the first finger, then clear the press if the browser takes the gesture.
      const ink = () => volume.evaluate((el) => getComputedStyle(el, "::after").boxShadow);
      const resting = await ink();
      await session.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y, id: 1 }],
      });
      expect(await ink()).not.toBe(resting);
      await session.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
      expect(await ink()).toBe(resting);
      await session.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y, id: 1 }],
      });
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      expect.soft(await ink()).toBe(resting);
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect(page).toHaveURL(/\/discover$/);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expectZoomPan(volume);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page).toHaveURL(/\/discover$/);
      const box = await volume.boundingBox();
      if (!box) throw Error("Missing cover");
      for (let dx = 0; dx <= 90; dx += 15) {
        await session.send("Input.dispatchTouchEvent", {
          type: dx ? "touchMove" : "touchStart",
          touchPoints: [{ x: box.x + box.width / 2 - dx, y: box.y + box.height / 2 }],
        });
      }
      expect(await ink()).not.toBe(resting);
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect(page.getByRole("dialog")).toHaveCount(0);
      for (const distance of [35, 50, 70, 90, 110, 130]) {
        await session.send("Input.dispatchTouchEvent", {
          type: distance === 35 ? "touchStart" : "touchMove",
          touchPoints: [
            { x: x - distance, y, id: 1 },
            { x: x + distance, y, id: 2 },
          ],
        });
      }
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect
        .poll(() => page.evaluate(() => window.visualViewport?.scale))
        .toBeGreaterThan(1.2);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page).toHaveURL(/\/discover$/);
      expect(await ink()).toBe(resting);
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
      await volume.tap();
      await expect(page.getByRole("dialog")).toBeVisible();
      expect(writes).toBe(0);
    },
  );
}

test.describe("desktop Discover covers", () => {
  test.use({
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    hasTouch: false,
    deviceScaleFactor: 1,
  });
  for (const tracked of [false, true])
    test(
      "opens " + (tracked ? "Show" : "a story") + " in a new tab without leaving the issue",
      async ({ page, context }) => {
        const pass = process.env.E2E_OWNER_PASSPHRASE;
        if (!pass) throw Error("Requires isolated browser test");
        await page.goto("/");
        await page.getByLabel("Passphrase").fill(pass);
        await page.getByRole("button", { name: "Unlock" }).click();
        await page.locator(".key-guide:enabled").waitFor({ state: "attached" });
        const picks = issue.picks.map((card) => ({
          ...card,
          poster: "/issue-cat.webp",
          inLibrary: tracked,
        }));
        const responses = [{ revision: "cover", spotlight: null }, { ...issue, picks }, []];
        await context.route("**/*", (route) => {
          const req = route.request();
          if (req.resourceType() === "document")
            return route.fulfill({ contentType: "text/html", body: "<p>Local destination</p>" });
          if (!req.url().includes("/_serverFn/")) return route.continue();
          const result = responses.shift();
          return result ? route.fulfill({ json: { result } }) : route.abort();
        });
        await page.getByRole("link", { name: "Discover", exact: true }).click();
        const cover = page.getByLabel(/Open .* · Celbound Paper boat/);
        const destination = tracked ? "/show/61" : "/discover#anime-11";
        // A drag can end in auxclick. Only the next deliberate click opens a tab.
        await cover.hover();
        const box = await cover.boundingBox();
        if (!box) throw Error("Missing cover");
        await page.mouse.down({ button: "middle" });
        await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 6 });
        await page.mouse.up({ button: "middle" });
        for (const button of ["middle", "left"] as const) {
          const [tab] = await Promise.all([
            context.waitForEvent("page", { timeout: 3000 }),
            cover.click({ button, modifiers: button === "left" ? ["ControlOrMeta"] : [] }),
          ]);
          await expect(tab).toHaveURL(destination);
          await expect(page).toHaveURL("/discover");
          await expect(page.getByRole("dialog")).toHaveCount(0);
          await tab.close();
          expect(context.pages()).toHaveLength(1);
        }
        await cover.click();
        await expect(page).toHaveURL(destination);
        if (!tracked) await expect(page.getByRole("dialog")).toBeVisible();
      },
    );
});

test("adding a seasonal pick without TMDB gives host-independent setup guidance", async ({
  page,
}) => {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).tap();
  await page.locator(".key-guide:enabled").waitFor({ state: "attached" });
  const responses = [
    { revision: "new", spotlight: null },
    { ...issue, catalogConfigured: false },
    [],
  ];
  await page.route("**/_serverFn/**", (route) => {
    const result = responses.shift();
    return result ? route.fulfill({ json: { result } }) : route.abort();
  });
  await page.getByRole("link", { name: "Discover", exact: true }).tap();
  await page.getByRole("button", { name: "Add Paper boat", exact: true }).tap();
  await expect(page.getByText("Set the TMDB read token to add shows.")).toBeVisible();
  await page.locator("#pick-11").tap();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Paper boat" })).toBeVisible();
  await expect(dialog.getByText("Your library favours Adventure")).toBeVisible();
  await expect(dialog.getByRole("region", { name: "Series details" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Plan series" }).tap();
  await expect(page.getByText("Set the TMDB read token to add shows.")).toBeVisible();
});

test("a direct Search preview without TMDB keeps local commands and Back available", async ({
  page,
}) => {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).tap();
  await page.locator(".key-guide:enabled").waitFor({ state: "attached" });
  await page.goto("/search#anime-123");
  await expect(page.getByText(/This preview needs a TMDB read token/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("searchbox").fill("lib");
  await expect(page.getByRole("link", { name: "Go to Library" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/");
});
