import { expect, test, type Page } from "@playwright/test";

async function unlock(page: Page) {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.locator(".key-guide:enabled").waitFor({ state: "attached" });
}

async function touch(page: Page) {
  const session = await page.context().newCDPSession(page);
  function send(
    type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
    points: [number, number][],
  ) {
    return session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  }
  return {
    start: (x: number, y: number) => send("touchStart", [[x, y]]),
    move: (x: number, y: number) => send("touchMove", [[x, y]]),
    pinch: (x: number, y: number) =>
      send("touchStart", [
        [x, y],
        [x + 50, y],
      ]),
    end: () => send("touchEnd", []),
    cancel: () => send("touchCancel", []),
  };
}

test.describe("chapter swipes", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("a deliberate touch commits once and Android Back reverses the visit", async ({ page }) => {
    await unlock(page);
    const gesture = await touch(page);
    const original = await page.evaluate(() => history.length);
    const documents: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "document") documents.push(request.url());
    });
    const heading = page.getByRole("heading", { name: "Up Next", exact: true });
    const before = await heading.evaluate((el) => el.getBoundingClientRect().x);
    await gesture.start(260, 42);
    await gesture.move(200, 41);
    await gesture.move(125, 43);
    await expect
      .poll(() => heading.evaluate((el) => el.getBoundingClientRect().x))
      .toBeLessThan(before);
    await page.screenshot({ path: test.info().outputPath("chapter-peek.png") });
    expect(await heading.evaluate((el) => el.getBoundingClientRect().left)).toBeGreaterThanOrEqual(
      0,
    );
    await expect(page).toHaveURL(/\/$/);
    await gesture.end();
    await expect(page).toHaveURL(/\/library$/, { timeout: 1200 });
    await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
    expect(await page.evaluate(() => history.length)).toBe(original + 1);
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Up Next", exact: true })).toBeVisible();
    expect(documents).toEqual([]);
  });

  test("the chapter edge follows the thumb back across the commit point and settles on release", async ({
    page,
  }) => {
    await unlock(page);
    const gesture = await touch(page);
    const tab = page.getByRole("link", { name: "Library", exact: true });
    const edge = () => tab.evaluate((el) => parseFloat(getComputedStyle(el, "::after").width) || 0);
    const heading = page.getByRole("heading", { name: "Up Next", exact: true });
    const start = await heading.boundingBox();
    await gesture.start(270, 42);
    await gesture.move(231, 42);
    await expect.poll(edge).toBeGreaterThan(0);
    const first = await edge();
    await gesture.move(96, 42);
    await expect.poll(edge, { timeout: 900 }).toBeGreaterThan(first * 2);
    await page.screenshot({ path: test.info().outputPath("open-sheet.png") });
    await gesture.move(231, 42);
    await expect.poll(edge).toBeCloseTo(first, 0);
    await gesture.end();
    await expect.poll(edge).toBe(0);
    await expect.poll(() => heading.boundingBox()).toEqual(start);
    await expect(page).toHaveURL(/\/$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });

  test("a reversed, short, vertical, interrupted or edge drag never requests the next edition", async ({
    page,
  }) => {
    await unlock(page);
    await page.getByRole("link", { name: "Library", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
    const requests: string[] = [];
    await page.route("**/_serverFn/**", async (route) => {
      requests.push(route.request().url());
      await route.abort();
    });
    const gesture = await touch(page);
    await gesture.start(260, 42);
    await gesture.move(100, 42);
    await gesture.move(252, 42);
    await gesture.end();
    await gesture.start(260, 42);
    await gesture.move(225, 42);
    await gesture.end();
    await gesture.start(260, 42);
    await gesture.move(130, 42);
    await gesture.cancel();
    await gesture.start(18, 42);
    await gesture.move(225, 42);
    await gesture.end();
    await gesture.start(185, 120);
    await gesture.move(160, 220);
    await gesture.move(60, 225);
    await gesture.end();
    await gesture.start(365, 42);
    await gesture.move(85, 42);
    await gesture.end();
    await gesture.start(225, 42);
    await gesture.pinch(225, 42);
    await gesture.cancel();
    await expect(page).toHaveURL(/\/library$/);
    expect(requests).toEqual([]);
  });

  test("native controls, a horizontal queue and text selection keep their own gestures", async ({
    page,
  }) => {
    await unlock(page);
    await page.getByRole("link", { name: "Library", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
    const gesture = await touch(page);
    await gesture.start(348, 35);
    await gesture.move(210, 35);
    await gesture.end();
    await page.evaluate(() => {
      const rail = document.createElement("div");
      rail.className = "episode-rail";
      rail.style.cssText = "display:block;overflow-x:auto;width:350px;height:75px";
      const item = document.createElement("div");
      item.style.cssText = "width:900px;height:100%";
      rail.append(item);
      document.querySelector("main")?.prepend(rail);
    });
    const rail = page.locator("main .episode-rail").first();
    const y = (await rail.boundingBox())?.y;
    if (y === undefined) throw Error("Missing queue");
    await gesture.start(280, y + 30);
    await gesture.move(196, y + 30);
    await gesture.move(130, y + 30);
    await gesture.end();
    await expect.poll(() => rail.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await page.evaluate(() => {
      const heading = document.querySelector("h1");
      if (heading) document.getSelection()?.selectAllChildren(heading);
    });
    await gesture.start(185, 43);
    await gesture.move(40, 43);
    await gesture.end();
    await expect(page).toHaveURL(/\/library$/);
  });

  test("the chapter stops at each end and lets the page scroll vertically", async ({ page }) => {
    await unlock(page);
    const gesture = await touch(page);
    await gesture.start(126, 42);
    await gesture.move(296, 42);
    await gesture.end();
    await expect(page).toHaveURL(/\/$/);
    await page.getByRole("link", { name: "Calendar", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
    await gesture.start(265, 34);
    await gesture.move(107, 34);
    await gesture.end();
    await page.evaluate(() => {
      const main = document.querySelector("main");
      if (main) main.style.minHeight = "180vh";
    });
    await gesture.start(190, 625);
    await gesture.move(192, 490);
    await gesture.move(192, 320);
    await gesture.end();
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(50);
    await expect(page).toHaveURL(/\/calendar$/);
  });

  test("reduced motion still allows a swipe with no moving content", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await unlock(page);
    await page.getByRole("link", { name: "Library", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
    const gesture = await touch(page);
    const heading = page.getByRole("heading", { name: "Library", exact: true });
    const start = await heading.boundingBox();
    await gesture.start(96, 32);
    await gesture.move(240, 34);
    expect(await heading.boundingBox()).toEqual(start);
    await gesture.end();
    await expect(page).toHaveURL(/\/$/, { timeout: 1200 });
    await expect(page.getByRole("heading", { name: "Up Next", exact: true })).toBeVisible();
    expect(await page.locator("main").evaluate((el) => el.getAnimations().length)).toEqual(0);
  });
});

test("desktop touch does not replace normal tabs", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await unlock(page);
  const gesture = await touch(page);
  await gesture.start(725, 47);
  await gesture.move(430, 47);
  await gesture.end();
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
  await expect(page.getByText(/Opening Library/)).toHaveCount(0);
  await page.screenshot({
    path: test.info().outputPath("chapter-desktop.png"),
    animations: "disabled",
  });
});
