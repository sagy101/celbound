import { deferred } from "../../src/tests/deferred";
import { test, expect, type CDPSession, type Page, type Route } from "@playwright/test";
import { countryRows, detectCountry } from "./device-country";
import { drainPageRoutes, enableCatalogFixture } from "./library-fixture";
import { markThroughSecondEpisode } from "./mark-through";
import { testDatabase, testPassphrase, unlockHome } from "./app-fixture";

test.afterEach(drainPageRoutes);

test("manual watch and undo persist through reload and navigation", async ({ page }) => {
  const pass = testPassphrase();
  const db = testDatabase();
  try {
    db.pragma("foreign_keys=ON");
    db.exec(`INSERT INTO show VALUES(7,'Night train','Night train','A train on its final journey.',NULL,NULL,'Returning Series','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
 INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
 (1,7,1,1,'Arrival','2020-01-01'),(2,7,1,2,'Departure','2020-01-02'),(3,7,1,3,'Last stop','2020-01-03'),(4,7,1,4,'Reunion','2020-01-04');
 INSERT INTO watch_state VALUES(1,1,'2020-01-01','import')`);
    await unlockHome(page, pass);
    const mark = page.getByRole("button", { name: /Mark Night train season 1 episode 2 watched/ });
    await mark.click({ timeout: 5000 });
    await expect(page.getByText("Last stop")).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(mark).toBeEnabled();
    await page.reload();
    await mark.click();
    await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
    await page.reload();
    await expect(page.getByText("Last stop")).toBeVisible();
    await page.getByRole("link", { name: "Night train" }).first().click();
    await expect(page).toHaveURL(/\/show\/7$/);
    const other = await page.context().newPage();
    await other.goto("/show/7");
    await other.getByRole("button", { name: "Mark S01E03 watched", exact: true }).click();
    await expect(other.getByRole("button", { name: "Undo" })).toBeVisible();
    await other.close();
    await page.getByRole("button", { name: "Mark all watched · Season 1", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Mark S01E03 unwatched", exact: true }),
    ).toBeVisible();
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await undo.click();
    await expect(
      page.getByRole("button", { name: "Mark S01E04 watched", exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Mark S01E03 unwatched", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Mark S01E01 unwatched", exact: true }).click();
    await undo.click();
    await expect(
      page.getByRole("button", { name: "Mark S01E01 unwatched", exact: true }),
    ).toBeVisible();
    await expect
      .poll(() => db.prepare("SELECT source,changed_at FROM watch_state WHERE episode_id=1").get())
      .toEqual({ source: "import", changed_at: "2020-01-01" });
    const reset = page.getByRole("button", { name: "Mark all unwatched · Season 1" });
    await reset.press("Enter");
    await expect(undo).toBeVisible();
    await expect(reset).toBeFocused();
    const watched = () =>
      db
        .prepare(
          "SELECT episode_id FROM watch_state WHERE watched=1 AND episode_id BETWEEN 1 AND 4 ORDER BY episode_id",
        )
        .pluck()
        .all();
    expect(watched()).toEqual([]);
    const through = await markThroughSecondEpisode(page, "keyboard");
    await expect(through).toBeFocused();
    await expect.poll(watched).toEqual([1, 2]);
    await undo.click();
    await expect.poll(watched).toEqual([]);
    await page.getByRole("button", { name: "Paused" }).click();
    await expect(page.getByRole("button", { name: "Paused" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByRole("link", { name: "Library", exact: true }).click();
    await expect(page.getByText("Night train").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /Shortcuts/ })).toBeEnabled();
    await page.keyboard.press("?");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("searchbox")).toBeFocused();
    await page.getByRole("link", { name: "Calendar", exact: true }).click();
    await page.getByRole("button", { name: "Month", exact: true }).click();
    await expect(page.getByRole("button", { name: "Month", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=7 AND name='Night train'");
    db.close();
  }
});

test("Calendar hydrates without browser errors and changes views", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await unlockHome(page);
  await page.getByRole("link", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await expect(page.getByRole("button", { name: "Month", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(errors).toEqual([]);
});

test("switching chapters keeps a pending Home watch and Undo alive", async ({ page }) => {
  const pass = testPassphrase();
  const db = testDatabase();
  try {
    db.pragma("foreign_keys=ON");
    db.exec(`INSERT INTO show VALUES(79,'Maple','Maple','A city.',NULL,NULL,'Returning Series','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
 INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
 (711,79,1,1,'Welcome','2020-01-01'),(712,79,1,2,'Leaves','2020-01-02');
 INSERT INTO watch_state VALUES(711,1,'2020-01-01','import')`);
    await unlockHome(page, pass);
    await expect(page.getByRole("button", { name: /Shortcuts/ })).toBeEnabled();
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/_serverFn/**", async (route) => {
      if (route.request().method() === "POST") await blocked;
      await route.continue();
    });
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    try {
      await page.getByRole("button", { name: /Mark Maple season 1 episode 2 watched/ }).click();
      await page.getByRole("link", { name: "Library", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Your shows" })).toBeVisible();
      await page.getByRole("link", { name: /Maple/ }).click();
      await expect(
        page.getByRole("button", { name: "Mark S01E02 unwatched", exact: true }),
      ).toBeDisabled({ timeout: 1200 });
      await page.getByRole("link", { name: "Up Next", exact: true }).click();
      await expect(page).toHaveURL(/\/$/);
      await expect(
        page.getByRole("button", { name: /Mark Maple season 1 episode 2 watched/ }),
      ).toHaveCount(0);
      await page.getByRole("link", { name: "Library", exact: true }).click();
    } finally {
      release();
    }
    await expect(undo).toBeVisible({ timeout: 2000 });
    const bookmark = page.getByRole("status").filter({ hasText: "Caught up" });
    await expect(bookmark).toContainText("Maple marked watched");
    await undo.click();
    await expect(bookmark).toHaveCount(0);
    await expect(page.getByText("Watch history restored")).toBeVisible();
    await expect
      .poll(() => db.prepare("SELECT watched FROM watch_state WHERE episode_id=712").get())
      .toBeUndefined();
    await page.getByRole("link", { name: /Maple/ }).click();
    await expect(page.getByRole("heading", { name: "Episode guide" })).toBeVisible();
    // Completed Undo confirmations should not cover the next chapter's season controls.
    await expect(page.getByText("Watch history restored")).toHaveCount(0, { timeout: 800 });
    db.exec("UPDATE show SET tmdb_status='Ended' WHERE tmdb_id=79");
    await page.getByRole("button", { name: "Mark S01E02 watched", exact: true }).click();
    const finished = page.getByRole("status").filter({ hasText: "Series completed" });
    await expect(finished).toContainText("Maple");
    await expect(undo).toBeVisible();
    await page.getByRole("link", { name: "Library", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Your shows" })).toBeVisible();
    await undo.click({ timeout: 2000 });
    await expect
      .poll(() => db.prepare("SELECT watched FROM watch_state WHERE episode_id=712").get())
      .toBeUndefined();
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=79 AND name='Maple'");
    db.close();
  }
});

for (const short of [false, true]) {
  test(
    "internal links and shortcuts retain the document and Search on Back" +
      (short ? " in landscape" : ""),
    async ({ page }) => {
      await unlockHome(page);
      await expect(page.getByRole("button", { name: /Shortcuts/ })).toBeEnabled();
      const reloads: string[] = [];
      page.on("request", (request) => {
        if (request.resourceType() === "document") reloads.push(new URL(request.url()).pathname);
      });
      await page.getByRole("link", { name: "Library", exact: true }).click();
      await expect(page.getByRole("button", { name: /Shortcuts/ })).toBeEnabled();
      if (short) await page.setViewportSize({ width: 568, height: 320 });
      await page.keyboard.press("Control+k");
      const input = page.getByRole("searchbox");
      await expect(input).toBeFocused();
      await input.fill("c");
      const calendar = page.getByRole("link", { name: "Go to Calendar" });
      if (short) {
        await calendar.evaluate((el) => {
          el.scrollIntoView({ block: "center", behavior: "instant" });
        });
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
      }
      await calendar.click();
      await expect(page.getByRole("button", { name: "Month", exact: true })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(/\/search$/);
      expect(reloads).toEqual([]);
      await expect(input).toHaveValue("c");
      await expect(input).toBeFocused();
      await input.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                resolve();
              }),
            ),
          ),
      );
      await expect(input).toBeInViewport({ ratio: 1 });
      await expect(input).toBeFocused();
      await page.goForward();
      await expect(page).toHaveURL(/\/calendar$/);
      await expect(page.getByText(/Opening Calendar/)).toHaveCount(0);
    },
  );
}

test("a signed-out server response clears the signed-in document", async ({ page }) => {
  await unlockHome(page);
  await expect(page.getByRole("button", { name: /Shortcuts/ })).toBeEnabled();
  await enableCatalogFixture(page);
  await detectCountry(page);
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Shortcuts/ })).toBeEnabled();
  await page.evaluate(() => {
    localStorage.setItem("celbound.device-country", "JP:" + String(Date.now()));
    localStorage.setItem("celbound.device-country.pending", "legacy");
  });
  // A rejected request must forget the country even if the login page cannot load.
  const observer = await page.context().newPage();
  await observer.goto("/login");
  let beforeLogin: number | undefined;
  await page.route("**/login", async (route) => {
    if (route.request().isNavigationRequest()) beforeLogin = (await countryRows(observer)).length;
    await route.continue();
  });
  await page.context().clearCookies();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/, { timeout: 2000 });
  expect(beforeLogin).toBe(0);
  await expect(page.getByLabel("Passphrase")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("celbound.device-country"))).toBeNull();
});

for (const delayed of ["401", "401 from HEAD"]) {
  test(`a delayed ${delayed} preserves the country detected after signing back in`, async ({
    page,
    context,
  }) => {
    const pass = testPassphrase();
    const unlock = async (tab: Page) => {
      await unlockHome(tab, pass);
      await expect(tab.getByRole("button", { name: /Shortcuts/ })).toBeEnabled();
    };
    // A clock tick cannot prove the renewal happened after the request.
    await page.clock.setFixedTime(new Date());
    await unlock(page);
    const held = await page.evaluateHandle((head) => {
      const send = window.fetch.bind(window);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      // Hold the actual reply after fetch resolves. The HEAD timeout must not
      // turn a delayed negative result into a network failure on a slow runner.
      const status = new Promise<number>((resolve) => {
        window.fetch = async (...args) => {
          const response = await send(...args);
          const path = new URL(response.url).pathname;
          if (
            head ? path === "/login" && args[1]?.method === "HEAD" : path.startsWith("/_serverFn/")
          ) {
            window.fetch = send;
            resolve(response.status);
            await gate;
          }
          return response;
        };
      });
      return { status, release };
    }, delayed === "401 from HEAD");
    await context.clearCookies();
    const shelf = page.waitForResponse((r) => !!r.request().headers()["x-celbound-shelf"]);
    await page.getByRole("link", { name: "Library", exact: true }).click();
    expect((await shelf).status()).toBe(401);
    expect(await held.evaluate(({ status }) => status)).toBe(401);
    const renewed = await context.newPage();
    await unlock(renewed);
    await enableCatalogFixture(renewed);
    const saved = await detectCountry(renewed);
    await held.evaluate(({ release }) => {
      release();
    });
    await expect(page.getByLabel("Passphrase")).toBeVisible();
    expect(await countryRows(renewed)).toEqual(saved);
    await renewed.reload();
    await expect(renewed.getByRole("button", { name: "Refresh location" })).toBeVisible();
    expect(await countryRows(renewed)).toEqual(saved);
  });
}

function seedShow(id: number, title: string) {
  const db = testDatabase();
  try {
    db.prepare(
      `INSERT INTO show VALUES(?,?,?,'A journey.',NULL,NULL,'Returning Series','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01')`,
    ).run(id, title, title);
    const episode = db.prepare(
      "INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES (?,?,1,?,?,'2020-01-01')",
    );
    for (const number of [1, 2, 3])
      episode.run(id * 10 + number, id, number, title + " " + String(number));
    db.prepare("INSERT INTO watch_state VALUES(?,1,'2020-01-01','import')").run(id * 10 + 1);
  } finally {
    db.close();
  }
}

async function blockChanges(page: Page, count: number) {
  await unlockHome(page);
  await expect(page.getByRole("button", { name: /Shortcuts/ })).toBeEnabled();
  const blocked: Route[] = [];
  await page.route("**/_serverFn/**", async (route) => {
    if (route.request().method() === "POST" && blocked.length < count) blocked.push(route);
    else await route.fallback();
  });
  return async (index: number) => {
    await expect.poll(() => blocked.length).toBe(index + 1);
    const request = blocked[index];
    if (!request) throw Error("Missing held request");
    return request;
  };
}

test.describe("Changes in flight", () => {
  // Nested teardown runs before file-level cleanup. Finish reads before deleting fixtures.
  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: "wait" });
    const db = testDatabase();
    try {
      db.pragma("foreign_keys = ON");
      db.exec("DELETE FROM show WHERE tmdb_id IN (1001,1002,1003,1004)");
    } finally {
      db.close();
    }
  });

  async function undoInLibrary(page: Page, setup?: { revisit?: boolean; zoom?: CDPSession }) {
    seedShow(1001, "Sea Glass");
    const held = await blockChanges(page, 2);
    const watch = page.getByRole("button", { name: /Mark Sea Glass season 1 episode 2 watched/ });
    const library = page.getByRole("link", { name: "Library", exact: true });
    const home = page.getByRole("link", { name: "Up Next", exact: true });
    if (setup?.revisit) {
      await page.getByRole("link", { name: "Skip to content" }).press("Enter");
      await expect(page).toHaveURL(/#content$/);
      await home.press("Enter");
      await expect(page).toHaveURL(/\/$/);
    }
    if (setup?.zoom) {
      await page.setViewportSize({ width: 360, height: 800 });
      await setup.zoom.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
      await expect.poll(() => page.evaluate(() => visualViewport?.scale)).toBe(2);
    }
    await watch.press("Enter");
    await (await held(0)).continue();
    await expect(page.getByRole("button", { name: /episode 3 watched/ })).toBeEnabled();
    await library.press("Enter");
    await expect(library).toHaveAttribute("aria-current", "page");
    const button = page.getByRole("button", { name: "Undo", exact: true });
    return { home, library, watch, button, held };
  }

  for (const timing of ["settled", "pending"]) {
    test(`Back after a ${timing} keyboard Undo in Library starts on the Up Next link`, async ({
      page,
    }) => {
      const { home, library, watch, button, held } = await undoInLibrary(page, {
        revisit: timing === "settled",
      });
      await button.press("Enter");
      const undo = await held(1);
      if (timing === "pending") {
        try {
          await page.goBack();
          await expect(home).toHaveAttribute("aria-current", "page");
          await expect(home).not.toBeFocused();
        } finally {
          await undo.continue();
        }
      } else {
        await undo.continue();
        await expect(page.getByText("Watch history restored")).toBeVisible();
        // Headless Chromium delivers the shortcut keys but leaves navigation to the harness.
        await page.keyboard.press("Alt+ArrowLeft");
        await page.goBack();
      }
      await expect(watch).toBeEnabled();
      await expect(home).toBeFocused({ timeout: 1500 });
      await expect(home).toBeInViewport({ ratio: 1 });
      expect(await home.evaluate((link) => link.matches(":focus-visible"))).toBe(true);
      await page.keyboard.press("Tab");
      await expect(library).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("link", { name: "Discover", exact: true })).toBeFocused();
    });
  }

  test.describe("Magnified chapter return", () => {
    test.use({ isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    for (const action of ["Watch", "Watch and Undo"]) {
      test(`Back reveals the entire Up Next link when zoomed before ${action}`, async ({
        page,
      }) => {
        const zoom = await page.context().newCDPSession(page);
        const { home, button, held, watch } = await undoInLibrary(page, { zoom });
        if (action === "Watch and Undo") {
          await page.keyboard.press("g");
          await page.keyboard.press("z");
          await expect(button).toBeFocused();
          await page.keyboard.press("Enter");
          await (await held(1)).continue();
          await expect(page.getByText("Watch history restored")).toBeVisible();
        }
        await page.goBack();
        if (action === "Watch and Undo") await expect(watch).toBeEnabled();
        await expect(home).toBeFocused();
        await expect
          .poll(
            () =>
              home.evaluate((link) => {
                const view = visualViewport;
                const box = link.getBoundingClientRect();
                return (
                  view?.scale === 2 &&
                  link.matches(":focus-visible") &&
                  box.left >= view.offsetLeft &&
                  box.right <= view.offsetLeft + view.width &&
                  box.top >= view.offsetTop &&
                  box.bottom <= view.offsetTop + view.height
                );
              }),
            { timeout: 1500 },
          )
          .toBe(true);
        await zoom.detach();
      });
    }
  });

  for (const reason of ["pointer Undo", "newer keyboard focus", "later scroll"]) {
    test(`Back from Library leaves focus alone after ${reason}`, async ({ page }) => {
      const { home, watch, button, held } = await undoInLibrary(page);
      if (reason === "later scroll") await page.setViewportSize({ width: 360, height: 480 });
      if (reason === "pointer Undo") await button.click();
      else await button.press("Enter");
      const undo = await held(1);
      try {
        await page.goBack();
        await expect(home).toHaveAttribute("aria-current", "page");
        if (reason === "newer keyboard focus") {
          // Even a control that subsequently loses focus supersedes the old Undo.
          const search = page.getByRole("link", { name: "Search", exact: true });
          await search.focus();
          await search.blur();
        } else if (reason === "later scroll") {
          await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise(requestAnimationFrame);
            await new Promise(requestAnimationFrame);
            window.scrollTo({ top: 60, behavior: "instant" });
          });
          await expect.poll(() => page.evaluate(() => scrollY)).toBe(60);
        }
      } finally {
        await undo.continue();
      }
      await expect(watch).toBeEnabled();
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await expect(home).not.toBeFocused();
    });
  }

  for (const chapter of ["Up Next", "Show"]) {
    test(`a late ${chapter} refresh leaves Undo usable without replaying Watch`, async ({
      page,
    }) => {
      seedShow(1001, "Sea Glass");
      await unlockHome(page);
      await expect(page.locator(".key-guide:enabled")).toBeAttached();
      if (chapter === "Show") await page.locator('a[href="/show/1001"]').first().click();
      const mark =
        chapter === "Show"
          ? page.getByRole("button", { name: "Mark S01E02 watched", exact: true })
          : page.getByRole("button", { name: /Mark Sea Glass season 1 episode 2 watched/ });
      await expect(mark).toBeEnabled();
      const undo = page.getByRole("button", { name: "Undo", exact: true });
      const reads: Route[] = [];
      let writes = 0;
      await page.route("**/_serverFn/**", async (route) => {
        if (route.request().method() === "POST") writes++;
        else if (route.request().method() === "GET" && writes > reads.length && writes <= 2) {
          reads.push(route);
          return;
        }
        await route.continue();
      });
      try {
        await mark.click();
        await expect.poll(() => reads.length).toBe(1);
        await expect(undo).toBeEnabled();
        const point = (await mark.isVisible()) ? await mark.boundingBox() : null;
        if (point) await page.mouse.click(point.x + point.width / 2, point.y + point.height / 2);
        await undo.click({ timeout: 1500 });
        await expect.poll(() => reads.length).toBe(2);
        await expect(page.getByText("Watch history restored")).toBeVisible();
        expect(writes).toBe(2);
        await expect(mark).toBeDisabled({ timeout: 500 });
      } finally {
        await Promise.all(reads.map((read) => read.continue()));
      }
      await expect(mark).toBeEnabled();
      await mark.click();
      await expect(undo).toBeEnabled();
      expect(writes).toBe(3);
      await page.reload();
      await expect(
        page.getByRole("button", {
          name:
            chapter === "Show"
              ? "Mark S01E02 unwatched"
              : /Mark Sea Glass season 1 episode 3 watched/,
        }),
      ).toBeEnabled();
    });
  }

  for (const [from, to] of [
    ["Show", "Up Next"],
    ["Up Next", "Show"],
    ["Show", "Library"],
    ["Up Next", "Library"],
    ["Mark through S01E02", "Up Next"],
    ["Mark all watched · Season 1", "Library"],
  ] as const) {
    test(`a late save from ${from} keeps Undo usable in ${to}`, async ({ page }) => {
      seedShow(1001, "Sea Glass");
      const held = await blockChanges(page, 1);
      const home = page.getByRole("button", { name: /Mark Sea Glass season 1 episode 2 watched/ });
      const guide = page.getByRole("button", { name: "Mark S01E02 watched", exact: true });
      const show = page.locator('a[href="/show/1001"]').first();
      if (from === "Up Next") await home.click();
      else {
        await show.click();
        if (from === "Mark through S01E02") await markThroughSecondEpisode(page, "click");
        else if (from === "Show") await page.locator(".show-next").click();
        else await page.getByRole("button", { name: from, exact: true }).click();
      }
      const write = await held(0);
      const spine = page.getByRole("button", { name: "Watch S01E02 · Sea Glass", exact: true });
      if (to === "Library") {
        await page.getByRole("link", { name: "Library", exact: true }).click();
        await page.getByRole("button", { name: "Spines", exact: true }).click();
        await expect(spine).toBeDisabled();
      } else if (to === "Up Next") {
        await page.getByRole("link", { name: "Up Next", exact: true }).click();
        await expect(page.locator(".weekly-cover")).toBeVisible();
      } else {
        await show.click();
        await expect(page.getByRole("button", { name: "Mark S01E02 unwatched" })).toBeDisabled();
      }

      // Retain the actual pre-Undo response, even if it arrives after the correction.
      let release!: () => void;
      const wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      let captured = false;
      const stale = to === "Library" ? spine : to === "Show" ? guide : home;
      await page.route(
        "**/_serverFn/**",
        async (route) => {
          expect(route.request().method()).toBe("GET");
          const response = await route.fetch();
          expect(response.ok()).toBe(true);
          captured = true;
          await wait;
          await route.fulfill({ response });
        },
        { times: 1 },
      );
      try {
        await write.continue();
        await expect.poll(() => captured).toBe(true);
        const undo = page.getByRole("button", { name: "Undo", exact: true });
        await expect(undo).toBeEnabled();
        await expect(stale.and(page.locator(":enabled"))).toHaveCount(0, { timeout: 500 });
        await undo.click();
        await expect(page.getByText("Watch history restored")).toBeVisible();
      } finally {
        release();
      }
      await expect(stale).toBeEnabled();
    });
  }

  test("overlapping saves retain both the failed title's Retry and the other Undo", async ({
    page,
  }) => {
    seedShow(1001, "Sea Glass");
    seedShow(1002, "Bamboo");
    const held = await blockChanges(page, 2);
    const mark = (name: string) =>
      page.getByRole("button", {
        name: new RegExp("Mark " + name + " season 1 episode 2 watched"),
      });
    await mark("Sea Glass").click();
    const first = await held(0);
    await mark("Bamboo").click();
    const second = await held(1);
    await first.abort();
    const retry = page.getByRole("button", { name: "Retry", exact: true });
    await expect(retry).toBeVisible();
    await second.continue();
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await expect(undo).toBeVisible();
    await expect(retry).toBeVisible({ timeout: 1000 });
    await undo.click();
    await expect(mark("Bamboo")).toBeEnabled();
    await retry.click();
    await expect(page.getByText("Sea Glass marked watched")).toBeVisible();
    await page.reload();
    await expect(mark("Bamboo")).toBeEnabled();
    await expect(mark("Sea Glass")).toHaveCount(0);
  });

  test("a late watch save leaves failed Discover for explicit retry and Back shows progress", async ({
    page,
  }) => {
    seedShow(1001, "Sea Glass");
    const held = await blockChanges(page, 1);
    await page.getByRole("button", { name: /Mark Sea Glass season 1 episode 2 watched/ }).click();
    const save = await held(0);

    // Discover is off on the test server. Use the saved watch as the retry's edition revision.
    const reads: string[] = [];
    await page.route("**/_serverFn/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      reads.push(path);
      if (reads.length === 1) return route.abort("internetdisconnected");
      if (path === reads[0]) {
        await expect(await route.fetch()).toBeOK();
        const db = testDatabase();
        try {
          const revision = db
            .prepare("SELECT changed_at FROM watch_state WHERE episode_id = 10012 AND watched = 1")
            .pluck()
            .get();
          if (typeof revision !== "string") throw Error("Retry preceded the episode 2 save");
          await route.fulfill({ json: { result: { revision, spotlight: null } } });
          return;
        } finally {
          db.close();
        }
      }
      const result =
        reads.length === 3
          ? {
              season: "Spring",
              nextSeason: "Summer",
              sequels: [],
              picks: [],
              upcoming: [],
              catalogConfigured: false,
            }
          : [];
      return route.fulfill({ json: { result } });
    });
    await page.keyboard.press("g");
    await page.keyboard.press("d");
    const retry = page.getByRole("button", { name: "Retry chapter" });
    await expect(retry).toBeEnabled();
    await save.continue();
    await expect(page.getByText("Sea Glass marked watched")).toBeVisible();
    expect(reads).toHaveLength(1);

    await expect(retry).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("No earlier matches found.")).toBeVisible();
    expect(reads[1]).toBe(reads[0]);
    expect(reads).toHaveLength(4);
    await page.unroute("**/_serverFn/**");
    await page.goBack();
    await expect(
      page.getByRole("button", { name: /Mark Sea Glass season 1 episode 3 watched/ }),
    ).toBeEnabled();
  });

  for (const [first, covered] of [
    ["older", false],
    ["newer", false],
    ["older", true],
    ["newer", true],
  ] as const) {
    test(
      "Back keeps the newer Add when the " +
        first +
        " save finishes first" +
        (covered ? " under Settings" : ""),
      async ({ page }) => {
        await enableCatalogFixture(page);
        await unlockHome(page);
        const result = ["Rain glass", "Rain station"].map((name, i) => ({
          name,
          tmdbId: 1001 + i,
          inLibrary: false,
          posterPath: null,
          firstAirDate: null,
        }));
        await page.route("**/_serverFn/**Rain**", (route) => route.fulfill({ json: { result } }));
        await page.getByRole("link", { name: "Search", exact: true }).click();
        await page.getByRole("searchbox").fill("Rain");
        async function submit(name: string) {
          await page.getByRole("button", { name: "Add " + name }).click();
          const held = deferred<Route>();
          await page.route("**/_serverFn/**", held.resolve, { times: 1 });
          await page.getByRole("button", { name: "Add to library" }).click();
          return held.promise;
        }
        const older = await submit("Rain glass");
        await page.getByRole("link", { name: "Calendar", exact: true }).click();
        await expect(page.getByRole("button", { name: "Month", exact: true })).toBeVisible();
        await page.goBack();
        const newer = await submit("Rain station");
        const settings = page.getByRole("dialog", { name: "Settings", exact: true });
        const receipt = page.getByText("Rain station is already in your library.");
        if (covered) {
          await page.getByRole("button", { name: "Settings", exact: true }).click();
          await expect(settings).toBeVisible();
        }

        // Simulate concurrent inserts so both real Add requests can succeed offline.
        for (const hit of result) seedShow(hit.tmdbId, hit.name);
        async function finish(save: Route) {
          // Settings can still be loading when the sheet becomes visible.
          let saved = false;
          const refresh = page.waitForResponse(
            (r) => {
              if (r.request() === save.request()) saved = true;
              return saved && r.url().includes("/_serverFn/") && r.request().method() === "GET";
            },
            { timeout: 4000 },
          );
          await save.continue();
          await refresh;
        }
        try {
          await finish(first === "older" ? older : newer);
          if (covered) {
            await expect(settings).toBeVisible();
            await expect(page.getByText("Rain glass is already in your library.")).toHaveCount(0);
            if (first === "newer") await expect(receipt).toBeAttached();
          } else if (first === "older") {
            expect(page.url()).toMatch(/\/search$/);
            await expect(page.getByRole("button", { name: "Adding…" })).toBeDisabled();
          } else {
            await expect(page).toHaveURL(/\/show\/1002$/);
          }
        } finally {
          await finish(first === "older" ? newer : older);
        }
        if (covered) {
          await expect(receipt).toBeAttached();
          await expect(settings).toBeVisible();
          await page.goBack();
          await expect(page).toHaveURL(/\/search$/);
          await expect(receipt).toBeVisible();
          return;
        }
        await expect(page).toHaveURL(/\/show\/1002$/);
        await expect(receipt).toBeVisible();
        await page.goBack();
        await expect(page.getByRole("link", { name: /Rain station.*In library/ })).toBeFocused();
      },
    );
  }

  for (const action of ["Add", "Remove"]) {
    test("late " + action + " keeps the user's Calendar history entry", async ({ page }) => {
      const add = action === "Add";
      const title = add ? "Afterlight" : "Summer rain";
      const tmdbId = add ? 1003 : 1004;
      if (!add) {
        seedShow(tmdbId, title);
        seedShow(1002, "Bamboo");
      }
      if (add) await enableCatalogFixture(page);
      const held = await blockChanges(page, 1);
      if (add) {
        await page.keyboard.press("Control+k");
        const search = page.getByRole("searchbox");
        await expect(search).toBeFocused();
        // Keep the real write idempotent by seeding a concurrent add after Search.
        await page.route(
          "**/_serverFn/**",
          (route) =>
            route.fulfill({
              json: {
                result: [
                  { name: title, tmdbId, inLibrary: false, posterPath: null, firstAirDate: null },
                ],
              },
            }),
          { times: 1 },
        );
        await search.fill(title);
        const opener = page.getByRole("button", { name: "Add " + title });
        await opener.click({ timeout: 3000 });
        await page.getByRole("button", { name: "Back to results" }).click();
        await expect(opener).toBeFocused();
        await expect(search).toHaveValue(title);
        await page.keyboard.press("Enter");
        await page.getByRole("button", { name: "Add to library" }).click();
      } else {
        await page.getByRole("link", { name: title, exact: true }).click();
        await page.getByRole("button", { name: "Remove show", exact: true }).click();
        await page.getByRole("button", { name: "Confirm removal" }).click();
      }
      const request = await held(0);
      await page.getByRole("link", { name: "Calendar", exact: true }).click();
      await expect(page.getByRole("button", { name: "Month", exact: true })).toBeVisible();
      const refresh = page.waitForResponse(
        (response) =>
          response.url().includes("/_serverFn/") && response.request().method() === "GET",
        { timeout: 4000 },
      );
      if (add) seedShow(tmdbId, title);
      await request.continue();
      await refresh;
      await expect(page).toHaveURL(/\/calendar$/, { timeout: 1200 });
      await page.getByRole("link", { name: "Library", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Your shows" })).toBeVisible();
      if (!add) await expect(page.getByRole("link", { name: /Bamboo/ })).toBeVisible();
      await expect(page.getByRole("link", { name: new RegExp(title) })).toHaveCount(add ? 1 : 0);
      await page.goBack();
      await expect(page).toHaveURL(/\/calendar$/);
    });
  }
});

test("unavailable show offers a reachable return to Library at both text sizes", async ({
  page,
}) => {
  const pass = testPassphrase();
  await page.setViewportSize({ width: 360, height: 800 });
  await unlockHome(page, pass);
  await expect(page.locator(".key-guide:enabled")).toBeAttached();
  await page.goto("/show/99999999");
  const back = page.getByRole("link", { name: "Return to Library" });
  await expect(back).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const percent of [100, 200]) {
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = String(size) + "%";
    }, percent);
    const heading = page.getByRole("heading", { level: 2 }).first();
    expect
      .soft(
        await heading.evaluate(
          (el) =>
            el.getBoundingClientRect().right -
            (el.parentElement?.getBoundingClientRect().right ?? 0),
        ),
      )
      .toBeLessThanOrEqual(0);
    await back.focus();
    await expect(back).toBeFocused();
    const box = await back.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return {
        height: rect.height,
        width: rect.width,
        overflow: el.scrollWidth - el.clientWidth,
        hit: el.contains(
          document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
        ),
      };
    });
    expect.soft(box.height).toBeGreaterThanOrEqual(44);
    expect.soft(box.width).toBeGreaterThanOrEqual(44);
    expect.soft(box.overflow).toBeLessThanOrEqual(1);
    expect.soft(box.hit).toBe(true);
  }
  await back.press("Enter");
  await expect(page).toHaveURL(/\/library$/);
});
