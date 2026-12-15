import { test, expect, type Page } from "@playwright/test";
import Database from "better-sqlite3";
import { basename, join } from "node:path";

const title = "The Wind and the Long Way Home Through the Forest and Across the Sea";
const next = "An unexpected detour through the hills";
const touch = {
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  reducedMotion: "reduce",
} as const;

function openArtworkDatabase() {
  const dir = process.env.DATA_DIR;
  if (!dir || !basename(dir).startsWith("tracktv-auth-test-"))
    throw Error("Requires isolated browser test database");
  return new Database(join(dir, "tracktv.sqlite"), { fileMustExist: true });
}

test.afterEach(() => {
  const db = openArtworkDatabase();
  try {
    db.pragma("foreign_keys = ON");
    db.prepare("DELETE FROM show WHERE tmdb_id=40").run();
  } finally {
    db.close();
  }
});

async function openReader(page: Page, artworkAvailable = true) {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test credentials");
  const db = openArtworkDatabase();
  try {
    db.pragma("foreign_keys = ON");
    db.prepare("DELETE FROM show WHERE tmdb_id=40").run();
    db.prepare(
      `INSERT INTO show VALUES(40,?,?, 'A passenger train.', '/gone.jpg','/earthrise.jpg','Returning Series','2001-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01')`,
    ).run(title, title);
    db.prepare(
      `INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date,still_path) VALUES
      (401,40,1,1087,'Welcome back','2022-01-01',NULL),
      (402,40,1,1088,?,'2022-01-02','/gone.jpg'),
      (403,40,1,1089,'Sunday departure','2022-01-03','/earthrise.jpg'),
      (404,40,1,1090,'Final stop',date('now','+1 day'),'/gone.jpg')`,
    ).run(next);
    db.exec("INSERT INTO watch_state VALUES(401,1,'2022-01-01','import')");
  } finally {
    db.close();
  }
  await page.route("https://image.tmdb.org/**", async (route) => {
    if (artworkAvailable && route.request().url().endsWith("earthrise.jpg"))
      await route.fulfill({
        path: "src/features/motion-lab/art/earthrise.jpg",
        headers: { "access-control-allow-origin": "*" },
      });
    else await route.fulfill({ status: 404 });
  });
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByText(next)).toBeVisible();
}

test.describe("Touch reader with reduced motion", () => {
  test.use(touch);
  test("fits long-running series, falls back to the backdrop and supports undo", async ({
    page,
  }) => {
    await openReader(page);
    const card = page.getByRole("article").filter({ hasText: next });
    const art = card.locator("img");
    await expect(art).toHaveAttribute("src", /earthrise\.jpg$/);
    await expect
      .poll(() =>
        art.evaluate((image) => image instanceof HTMLImageElement && image.naturalWidth > 0),
      )
      .toBe(true);
    await page.evaluate(() => document.fonts.ready);
    await expect(art).toHaveCSS("object-fit", "contain");
    const picture = await art.boundingBox();
    const frame = await card.locator(".card-art").boundingBox();
    const label = await card.getByText(/S1 · .* watched/).boundingBox();
    const check = await card.getByRole("button", { name: /Mark The Wind/ }).boundingBox();
    if (!picture || !label || !check) throw Error("Missing episode artwork or controls");
    expect(picture.x).toBeGreaterThanOrEqual(label.x + label.width);
    expect(picture.x + picture.width).toBeLessThan(check.x);
    if (!frame) throw Error("Expected cover art");
    expect(frame.width / frame.height).toBeCloseTo(16 / 9, 1);
    const summary = await page.getByText(next).boundingBox();
    if (!summary) throw Error("Expected episode title");
    expect(summary.width).toBeGreaterThan(110);
    expect(summary.x + summary.width).toBeLessThanOrEqual(frame.x + frame.width);
    const mark = page.getByRole("button", { name: /Mark The Wind .* episode 1088 watched/ });
    await mark.tap();
    await expect(page.getByText("Sunday departure")).toBeVisible();
    await expect(page.locator(".print-film")).toHaveCount(0);
    await page.getByRole("button", { name: "Undo", exact: true }).tap();
    await expect(mark).toBeEnabled();
    await page.touchscreen.tap(frame.x + frame.width / 2, frame.y + frame.height / 2);
    await expect(page).toHaveURL(/\/show\/40$/);
    const cover = page.getByRole("button", { name: "View artwork for " + title });
    await cover.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    const sheet = page.getByRole("dialog", { name: title + " artwork" });
    await expect(sheet.getByRole("alert")).toContainText("Artwork unavailable");
    await page.route("**/w780/gone.jpg", (route) =>
      route.fulfill({ path: "src/features/motion-lab/art/earthrise.jpg" }),
    );
    await sheet.getByRole("button", { name: "Retry artwork" }).press("Enter");
    await expect(sheet.getByRole("button", { name: "Close" })).toBeFocused({ timeout: 600 });
    await expect(sheet.getByRole("img")).toBeVisible();
    await sheet.getByRole("radio", { name: "Screen" }).tap();
    await sheet.getByRole("button", { name: "Close" }).focus();
    await page.keyboard.down("Enter");
    await expect(cover).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(cover).toBeFocused();
    await page.getByRole("link", { name: "Library", exact: true }).tap();
    await page.getByLabel("Filter by title").fill("wind");
    await page.getByRole("link", { name: /The Wind/ }).tap();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await page.getByRole("link", { name: "Calendar", exact: true }).tap();
    await page.getByRole("button", { name: "Month", exact: true }).tap();
    await expect(page.getByRole("group", { name: "Air dates" })).toBeVisible();
  });
});

test("prints a legible cover after a poster fails before hydration", async ({ page }) => {
  await openReader(page);
  await page.goto("/library");
  const link = page.getByRole("link", { name: /The Wind/ });
  await expect(link.getByText("TW", { exact: true })).toBeVisible();
  await link.click();
  await expect(page.getByRole("heading", { level: 1, name: "Show", exact: true })).toBeVisible();
  await expect(page.getByText("TW", { exact: true })).toBeVisible();
  if (!process.env.TMDB_API_TOKEN?.trim()) {
    await expect(page.getByRole("button", { name: /Where to watch/ })).toHaveCount(0, {
      timeout: 950,
    });
  }
  await page.keyboard.press("Control+k");
  await page.getByRole("searchbox", { name: "Search shows and commands" }).fill("Wind");
  const tracked = page.getByRole("link", { name: /The Wind.*In library/ });
  await expect(tracked).toBeVisible();
  await expect(tracked.locator("img")).toHaveCount(0);
});

test("prints the cover on keyboard focus and pointer entry, with a static reduced-motion alternative", async ({
  page,
}) => {
  await openReader(page);
  await page.goto("/library");
  await page.getByRole("searchbox", { name: "Filter by title" }).fill("wind");
  const poster = page.getByRole("link", { name: /The Wind/ });
  const lastFilter = page.getByRole("combobox", { name: "Sort by" });
  const prints = async () =>
    poster.evaluate((link) =>
      link.getAnimations({ subtree: true }).some((animation) => animation instanceof CSSAnimation),
    );
  await lastFilter.focus();
  await page.keyboard.press("Tab");
  await expect(poster).toBeFocused();
  expect(await prints()).toBe(true);
  await lastFilter.focus();
  await poster.hover();
  expect(await prints()).toBe(true);
  const art = poster.locator(".show-print-poster");
  const width = () => art.evaluate((image) => image.getBoundingClientRect().width);
  const restingWidth = await width();
  const target = await poster.boundingBox();
  await page.mouse.down();
  await expect.poll(width).toBeLessThan(restingWidth);
  expect(await poster.boundingBox()).toEqual(target);
  await page.mouse.up();
  await expect(page).toHaveURL(/\/show\/40$/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/library");
  await page.getByRole("searchbox", { name: "Filter by title" }).fill("wind");
  await lastFilter.focus();
  await page.keyboard.press("Tab");
  await expect(poster).toBeFocused();
  await poster.hover();
  expect(await prints()).toBe(false);
  expect(await poster.evaluate((link) => getComputedStyle(link).outlineStyle)).not.toBe("none");
  const still = await art.boundingBox();
  await page.mouse.down();
  expect(await art.boundingBox()).toEqual(still);
  await page.mouse.up();
  await expect(page).toHaveURL(/\/show\/40$/);
});

test("the fallback print stays inside its frame and leaves the full title readable", async ({
  page,
}) => {
  await openReader(page, false);
  const card = page.getByRole("article").filter({ hasText: next });
  const print = card.locator(".missing-art");
  await expect(print).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(await print.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  await expect(card.getByRole("link", { name: title })).toBeVisible();
  const label = card.getByText(next);
  expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("only offers watch when the keyboard handler is ready", async ({ page }) => {
  await openReader(page);
  const scripts = gate();
  await page.route("**/*.js", async (route) => {
    await scripts.promise;
    await route.continue();
  });
  const mark = page.getByRole("button", { name: /Mark The Wind .* episode 1088 watched/ });
  try {
    await page.goto("/", { waitUntil: "commit" });
    await expect(page.getByText(next)).toBeVisible();
    await expect(mark).toBeDisabled({ timeout: 1200 });
  } finally {
    scripts.resolve();
  }
  await expect(mark).toBeEnabled();
  await mark.press("Enter");
  await expect(
    page.getByRole("button", { name: /Mark The Wind .* episode 1089 watched/ }),
  ).toBeFocused();
});

test("one held Enter only marks one episode even after focus returns", async ({ page }) => {
  await openReader(page);
  const tick = (number: number) =>
    page.getByRole("button", {
      name: new RegExp("Mark The Wind .* episode " + String(number) + " watched"),
    });
  await expect(tick(1088)).toBeEnabled();
  await tick(1088).focus();
  await page.keyboard.down("Enter");
  try {
    await expect(tick(1089)).toBeEnabled();
    await expect(tick(1089)).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(tick(1089)).toBeFocused({ timeout: 900 });
  await page.keyboard.press("Enter");
  await expect(tick(1089)).toHaveCount(0);
});

test("the watch count and progress belong to the show link", async ({ page }) => {
  await openReader(page);
  const panel = page.getByRole("article").filter({ hasText: next });
  for (const label of [panel.getByText(/\d+ \/ \d+ watched/), panel.getByRole("progressbar")]) {
    await label.scrollIntoViewIfNeeded();
    const href = await label.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return document
        .elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        ?.closest("a")
        ?.getAttribute("href");
    });
    expect(href).toBe("/show/40");
  }
});

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((open) => {
    resolve = open;
  });
  return { promise, resolve };
}

for (const path of ["/search", "/library"]) {
  test("keeps a query typed before the app becomes interactive on " + path, async ({ page }) => {
    await openReader(page);
    const scripts = gate();
    await page.route("**/*.js", async (route) => {
      await scripts.promise;
      await route.continue();
    });
    const input = page.getByRole("searchbox");
    try {
      await page.goto(path, { waitUntil: "commit" });
      await input.fill(path === "/search" ? "Wind" : "Missing title");
    } finally {
      scripts.resolve();
    }
    if (path === "/library") {
      await expect(page.getByText("No matching shows")).toBeVisible();
      return;
    }
    await expect(page.getByRole("link", { name: /The Wind.*In library/ })).toBeVisible();
    await expect(input).toHaveValue("Wind");
  });
}

test("Discover is off until the operator enables AniList", async ({ page }) => {
  await openReader(page);
  await page.goto("/discover");
  await expect(page.getByRole("heading", { name: "Picks are off" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await page.getByRole("link", { name: "Browse Library" }).press("Enter");
  await expect(page).toHaveURL(/\/library$/);
});

test("prints a status while Discover waits for the seasonal lineup and respects reduced motion", async ({
  page,
}) => {
  await openReader(page);
  const pending = gate();
  const sent = gate();
  await page.locator(".key-guide:enabled").waitFor({ state: "attached" });
  let first = true;
  await page.route("**/_serverFn/**", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    if (first) {
      first = false;
      const spotlight = { title, season: 1, episode: 1090, date: "2029-10-05" };
      return route.fulfill({ json: { result: { revision: "fixture", spotlight } } });
    }
    sent.resolve();
    await pending.promise;
    await route.abort();
  });
  try {
    await page.getByRole("link", { name: "Discover", exact: true }).click();
    await sent.promise;
    const status = page.getByRole("status").filter({ hasText: "Opening this issue" });
    await expect(status).toBeVisible();
    await expect(status).toContainText(title);
    await expect(status).toContainText("S01E1090");
    await expect(status).not.toContainText("Final stop");
    const moving = () =>
      status.evaluate((el) =>
        el.getAnimations({ subtree: true }).some((a) => a.playState === "running"),
      );
    await expect.poll(moving, { timeout: 1100 }).toBe(true);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(moving, { timeout: 1100 }).toBe(false);
    await expect(status).toBeVisible();
  } finally {
    pending.resolve();
  }
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("only offers keyboard shortcuts once the keys work", async ({ page }) => {
  await openReader(page);
  const scripts = gate();
  await page.route("**/*.js", async (route) => {
    await scripts.promise;
    await route.continue();
  });
  const guide = page.getByRole("button", { name: /Shortcuts/i });
  try {
    await page.goto("/library", { waitUntil: "commit" });
    await expect(page.getByText(title).first()).toBeVisible();
    await expect(guide).toBeDisabled({ timeout: 1200 });
  } finally {
    scripts.resolve();
  }
  await expect(guide).toBeEnabled();
  await page.setViewportSize({ width: 800, height: 360 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await page.keyboard.press("?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  const close = dialog.getByRole("button", { name: "Close" });
  await expect(close).toBeFocused();
  const heading = dialog.getByRole("heading", { name: "Keyboard shortcuts" });
  await expect(heading).toBeInViewport({ ratio: 1, timeout: 1000 });
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const contrast = await close.evaluate((button) => {
    const keys = button.closest("dialog");
    if (!keys) throw Error("Missing keyboard help");
    const luminance = (rgb: string) => {
      const values = rgb.match(/[0-9.]+/g)?.map((channel) => {
        const v = Number(channel) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      if (values?.length !== 3) throw Error("Expected opaque RGB colour");
      const [red, green, blue] = values;
      if (red === undefined || green === undefined || blue === undefined)
        throw Error("Missing colour channel");
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const ring = luminance(getComputedStyle(button).outlineColor);
    const background = luminance(getComputedStyle(keys).backgroundColor);
    return (Math.max(ring, background) + 0.05) / (Math.min(ring, background) + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(3);
  const last = dialog.getByText("G Z", { exact: true });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.keyboard.press("?");
  await expect(heading).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "";
  });
  await guide.click();
  await expect(dialog).toBeVisible();
});

test("the matching poster carries into Show and back without moving its controls", async ({
  page,
}) => {
  await openReader(page);
  await page.route("**/w342/gone.jpg", (route) =>
    route.fulfill({
      path: "src/features/motion-lab/art/earthrise.jpg",
      headers: { "Cache-Control": "max-age=600" },
    }),
  );
  await page.goto("/library");
  await page.getByRole("searchbox", { name: "Filter by title" }).fill("wind");
  const link = page.getByRole("link", { name: /^Watching The Wind/ });
  await link.locator("img").evaluate(async (element) => {
    if (element instanceof HTMLImageElement) await element.decode();
  });
  await page.evaluate(() => {
    const transitions: string[] = [];
    const seen = new WeakSet<Animation>();
    function frame() {
      for (const animation of document.getAnimations()) {
        const effect = animation.effect;
        if (
          seen.has(animation) ||
          !(effect instanceof KeyframeEffect) ||
          !(effect.target instanceof HTMLImageElement) ||
          !effect.target.src.endsWith("/gone.jpg")
        )
          continue;
        seen.add(animation);
        transitions.push(location.pathname);
        document.body.dataset.transfers = transitions.join(",");
      }
      if (transitions.length < 3 && performance.now() < until) requestAnimationFrame(frame);
    }
    const until = performance.now() + 5000;
    requestAnimationFrame(frame);
  });
  const history = page.locator("body");
  await link.click();
  await expect(page.getByRole("button", { name: /View artwork/ })).toBeVisible();
  await expect(history).toHaveAttribute("data-transfers", "/show/40", { timeout: 950 });
  await page.goBack();
  await expect(link).toBeFocused();
  await expect(history).toHaveAttribute("data-transfers", "/show/40,/library", { timeout: 950 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await link.click();
  await expect(page.getByRole("button", { name: /View artwork/ })).toBeVisible();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(history).toHaveAttribute("data-transfers", "/show/40,/library");
});

for (const motion of ["no-preference", "reduce"] as const) {
  test(
    "Escape releases an interrupted shortcut sheet immediately with " + motion,
    async ({ page }) => {
      await page.emulateMedia({ reducedMotion: motion });
      await openReader(page);
      await expect(page.getByRole("button", { name: /Shortcuts/i })).toBeEnabled();
      const search = page.getByRole("link", { name: "Search", exact: true });
      const sheet = page.locator("dialog.keys");
      await search.focus();
      // Stop midway in each direction without relying on frame timings.
      const closing = await sheet.evaluate((dialog) => {
        if (!(dialog instanceof HTMLDialogElement)) throw Error("Missing Shortcuts dialog");
        const button = dialog.querySelector("button");
        if (!button) throw Error("Missing close control");
        function midway() {
          for (const animation of dialog.getAnimations()) {
            animation.pause();
            animation.currentTime = Number(animation.effect?.getTiming().duration) / 2;
          }
        }
        dialog.showModal();
        midway();
        button.click();
        const start = getComputedStyle(dialog).clipPath;
        midway();
        button.focus();
        const hit = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
        return {
          modal: dialog.matches(":modal"),
          folding: getComputedStyle(dialog).clipPath !== start,
          visible: dialog.getBoundingClientRect().height > 0,
          holdsPointer: dialog.contains(hit),
        };
      });
      expect(closing).toEqual({
        modal: false,
        folding: motion === "no-preference",
        visible: motion === "no-preference",
        holdsPointer: false,
      });
      await expect(search).toBeFocused();
      await page.keyboard.press("?");
      const close = sheet.getByRole("button", { name: "Close" });
      await expect(close).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(search).toBeFocused();
      await page.keyboard.press("/");
      await expect(page.getByRole("searchbox")).toBeFocused();
      await expect(sheet).toBeHidden();
    },
  );
}
