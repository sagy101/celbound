import { expect, test } from "@playwright/test";
import { deferred } from "../../src/tests/deferred";
import { clearCollection, collection, openCollection } from "./library-fixture";

test.afterEach(clearCollection);

for (const [layout, width] of [
  ["Posters", 1440],
  ["Spines", 390],
] as const) {
  test(
    "Back restores the opened series, reading place and keyboard resume link in " + layout,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await openCollection(page);
      const title = "Winter volume 064";
      const show = page.locator('a[href="/show/75064"]');
      await show.evaluate((el) => {
        window.scrollBy(0, el.getBoundingClientRect().top - 170);
      });
      const view = page.getByRole("button", { name: layout });
      const sort = page.getByLabel("Sort by");
      const resume = page.getByRole("link", { name: "Resume at " + title });
      if (layout === "Spines") {
        await view.press("Enter");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        await expect(resume).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(show).toBeFocused();
      }
      const y = await page.evaluate(() => window.scrollY);
      expect(y).toBeGreaterThan(2000);
      if (layout === "Spines") await page.keyboard.press("Enter");
      else {
        const box = await show.boundingBox();
        if (!box) throw Error("Expected visible series");
        await page.mouse.click(box.x + box.width / 2, box.y + 60);
      }
      await expect(page).toHaveURL(/\/show\/75064$/);
      await expect(page.getByRole("heading", { name: title, level: 2 })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(/\/library$/);
      await expect(page.getByLabel("Filter by title")).toHaveValue("Winter volume");
      await expect(page.getByLabel("Show status")).toHaveValue("plan");
      await expect(sort).toHaveValue("name");
      await expect(view).toHaveAttribute("aria-pressed", "true");
      await expect
        .poll(
          () =>
            show.evaluate(
              (el, y) => ({
                focused: el === document.activeElement,
                drift: Math.abs(window.scrollY - y),
              }),
              y,
            ),
          { timeout: 1200 },
        )
        .toEqual({ focused: true, drift: 0 });
      const other = page.getByRole("button", { name: layout === "Posters" ? "Spines" : "Posters" });
      await other.press("Enter");
      await expect(show).toHaveAttribute("aria-current", "location", { timeout: 700 });
      await view.press("Enter");
      await sort.focus();
      await page.keyboard.press("Tab");
      await expect(resume).toBeFocused({ timeout: 800 });
      await page.keyboard.press("Enter");
      await expect(show).toBeFocused();
      expect(await page.evaluate(() => window.scrollY)).toBe(y);
      await page.keyboard.press("Enter");
      await expect(page.getByRole("heading", { name: title, level: 2 })).toBeVisible();
      await page.getByRole("link", { name: "Library", exact: true }).click();
      await expect(page.getByLabel("Filter by title")).toHaveValue("");
      await expect(resume).toHaveCount(0);
    },
  );
}

for (const top of [225, 600])
  test(
    "Back after rotating keeps the opened spine in view from " + String(top),
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openCollection(page);
      await page.getByRole("button", { name: "Spines" }).click();
      const show = page.locator('a[href="/show/75064"]');
      await show.evaluate((el, y) => {
        window.scrollBy(0, el.getBoundingClientRect().top - y);
      }, top);
      await show.click();
      await expect(page).toHaveURL(/\/show\/75064$/);
      await expect(show).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Winter volume 064" })).toBeVisible();
      await page.setViewportSize({ width: 568, height: 320 });
      await page.goBack();
      await expect(show).toBeFocused();
      await expect(show).toBeInViewport({ ratio: 0.5, timeout: 700 });
      expect(
        await show.evaluate((el) => {
          const box = el.querySelector("h3")?.getBoundingClientRect();
          if (!box) throw Error("Missing title");
          return el.contains(
            document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
          );
        }),
      ).toBe(true);
    },
  );

test("rotating preserves the visible bookmark without pulling a distant title back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCollection(page);
  await page.getByRole("button", { name: "Spines" }).click();
  const show = page.locator('a[href="/show/75064"]');
  await show.evaluate((el) => {
    window.scrollBy(0, el.getBoundingClientRect().top - 225);
  });
  await show.click();
  await expect(page).toHaveURL(/\/show\/75064$/);
  await expect(show).toHaveCount(0);
  await page.goBack();
  await expect(show).toBeFocused();
  const name = show.getByRole("heading");
  await page.setViewportSize({ width: 568, height: 320 });
  await expect
    .poll(
      () =>
        name.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
          );
        }),
      { timeout: 750 },
    )
    .toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    window.scrollBy(0, 1500);
  });
  await expect(show).not.toBeInViewport();
  await page.setViewportSize({ width: 568, height: 320 });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(show).not.toBeInViewport();
});

test("a small scroll correction keeps the chosen column until that volume leaves view", async ({
  page,
}) => {
  await openCollection(page);
  const show = page.locator('a[href="/show/75064"]');
  await show.evaluate((el) => {
    window.scrollBy(0, el.getBoundingClientRect().top - 170);
  });
  await show.click();
  await expect(show).toHaveCount(0);
  await expect(page).toHaveURL(/\/show\/75064$/);
  await page.goBack();
  await expect(show).toBeFocused();
  const start = await page.evaluate(() => window.scrollY);
  await page.evaluate(() => {
    window.scrollBy(0, 4);
  });
  const spines = page.getByRole("button", { name: "Spines" });
  await spines.press("Enter");
  await expect(show).toHaveAttribute("aria-current", "location", { timeout: 800 });
  await page.getByRole("button", { name: "Posters" }).press("Enter");
  expect(await page.evaluate(() => window.scrollY)).toBe(start);
  await page.evaluate(() => {
    window.scrollBy(0, 1600);
  });
  await expect(show).not.toBeInViewport();
  await spines.press("Enter");
  await expect(show).not.toHaveAttribute("aria-current", "location");
  await expect(page.getByRole("link", { name: /Resume at Winter volume/ })).toHaveCount(1);
});

test("Back from Calendar leaves the reader on the active Library tab", async ({ page }) => {
  await openCollection(page);
  const library = page.getByRole("link", { name: "Library", exact: true });
  const calendar = page.getByRole("link", { name: "Calendar", exact: true });
  await calendar.press("Enter");
  await expect(calendar).toHaveAttribute("aria-current", "page");
  await expect(calendar).toBeFocused();
  await page.goBack();
  await expect(library).toHaveAttribute("aria-current", "page");
  await expect(library).toBeFocused({ timeout: 900 });
  await expect(page.getByLabel("Filter by title")).toHaveValue("Winter volume");
  await page.goForward();
  await expect(calendar).toHaveAttribute("aria-current", "page");
  await expect(calendar).toBeFocused();
});

test("Back through Show returns keyboard focus from Calendar to the chosen volume", async ({
  page,
}) => {
  await openCollection(page);
  const show = page.locator('a[href="/show/75066"]');
  await show.evaluate((el) => {
    el.scrollIntoView({ block: "center" });
  });
  const y = await page.evaluate(() => window.scrollY);
  await show.press("Enter");
  const title = page.getByRole("heading", { name: "Winter volume 066", level: 2 });
  await expect(title).toBeFocused();
  const calendar = page.getByRole("link", { name: "Calendar", exact: true });
  await calendar.press("Enter");
  await expect(calendar).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(title).toBeFocused({ timeout: 900 });
  await page.goBack();
  await expect(show).toBeFocused({ timeout: 900 });
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
});

test("a visible poster stays reachable on a shorter shelf after changing layouts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCollection(page);
  const show = page.locator('a[href="/show/75064"]');
  await show.evaluate((el) => {
    window.scrollBy(0, el.getBoundingClientRect().top - 600);
  });
  await show.press("Enter");
  await expect(show).toHaveCount(0);
  await page.goBack();
  await expect(show).toBeFocused();
  await page.setViewportSize({ width: 568, height: 320 });
  await show.evaluate((el) => {
    window.scrollBy(0, el.getBoundingClientRect().top - 125);
  });
  await expect(show).toBeInViewport();
  await page.getByRole("button", { name: "Spines" }).press("Enter");
  await expect(show).toHaveAttribute("aria-current", "location");
  await expect(show.getByRole("heading")).toBeInViewport({ timeout: 900 });
  await page.getByRole("button", { name: "Posters" }).press("Enter");
  await expect(show).toBeInViewport({ timeout: 900 });
});

test("a short desktop sidebar reveals the chapter selected by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 280 });
  await openCollection(page);
  const library = page.getByRole("link", { name: "Library", exact: true });
  const calendar = page.getByRole("link", { name: "Calendar", exact: true });
  await library.focus();
  await page.keyboard.down("Shift");
  await page.keyboard.press("G");
  await page.keyboard.press("C");
  await page.keyboard.up("Shift");
  await expect(calendar).toBeFocused({ timeout: 2000 });
  await expect(calendar).toBeInViewport({ ratio: 0.98, timeout: 800 });
  await page.goBack();
  await expect(library).toBeFocused();
  await expect(library).toBeInViewport({ ratio: 0.98 });
});

test("landscape title behind the phone tabs leaves focus on the visible Show heading", async ({
  page,
}) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await page.route("https://image.tmdb.org/**", (route) => route.abort());
  const db = collection();
  try {
    db.exec(
      "INSERT INTO show VALUES(75120,'Cloud','Cloud','In flight',NULL,'/sky.jpg','Returning Series','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01')",
    );
    await openCollection(page);
    await page.getByLabel("Filter by title").fill("Cloud");
    await page.locator('a[href="/show/75120"]').press("Enter");
    await expect(page.getByRole("heading", { name: "Cloud", level: 2 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Show", level: 1 })).toBeFocused({
      timeout: 900,
    });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=75120");
    db.close();
  }
});

test("Back through a scrolled guide returns to the chosen Library volume without jumping", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCollection(page);
  const db = collection();
  try {
    const insert = db.prepare(
      "INSERT INTO episode(tmdb_id, show_id, season_number, episode_number, name, air_date) VALUES (?,75066,1,?,?,'2020-01-01')",
    );
    db.transaction(() => {
      for (let i = 1; i <= 40; i++) insert.run(750660 + i, i, "Chapter " + String(i));
    })();
  } finally {
    db.close();
  }
  const show = page.locator('a[href="/show/75066"]');
  await show.evaluate((el) => {
    el.scrollIntoView({ block: "center" });
  });
  const shelfY = await page.evaluate(() => window.scrollY);
  await show.press("Enter");
  await expect(page.getByRole("heading", { name: "Winter volume 066", level: 2 })).toBeFocused();
  const chapter = page.getByRole("heading", { name: "Chapter 20", exact: true });
  await page.evaluate(() => document.fonts.ready);
  await chapter.evaluate((el) => {
    window.scrollBy(0, el.getBoundingClientRect().top - 40);
  });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const guideY = await page.evaluate(() => window.scrollY);
  expect(guideY).toBeGreaterThan(1000);
  const calendar = page.getByRole("link", { name: "Calendar", exact: true });
  await calendar.press("Enter");
  await expect(calendar).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(chapter).toBeInViewport();
  await expect(chapter).toBeFocused({ timeout: 900 });
  // Allow the few pixels of scroll anchoring present even without managed focus.
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - guideY)).toBeLessThan(8);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Mark S01E20 watched" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await page.goBack();
  await expect(show).toBeFocused({ timeout: 900 });
  expect(await page.evaluate(() => window.scrollY)).toBe(shelfY);

  // A reader moving focus before the arrival frame takes priority.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const action = document.querySelector<HTMLElement>(
        'button[aria-label="Mark S01E20 watched"]',
      );
      if (!action) return;
      observer.disconnect();
      action.focus({ preventScroll: true });
    });
    observer.observe(document.body, { subtree: true, childList: true });
  });
  await page.goForward();
  await expect(chapter).toBeInViewport();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(page.getByRole("button", { name: "Mark S01E20 watched" })).toBeFocused({
    timeout: 900,
  });
});

test("Back while Show is still loading preserves the selected poster across views", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 844 });
  await openCollection(page);
  const show = page.locator('a[href="/show/75064"]');
  await show.evaluate((el) => {
    scrollBy(0, el.getBoundingClientRect().top - 170);
  });
  const y = await page.evaluate(() => scrollY);
  let unblock!: () => void;
  const gate = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  let waiting = false;
  await page.route("**/_serverFn/**", async (route) => {
    if (!waiting) {
      waiting = true;
      await gate;
    }
    await route.continue();
  });
  try {
    await show.click();
    await expect(page).toHaveURL(/\/show\/75064$/);
    await expect.poll(() => waiting).toBe(true);
    await expect(show).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL(/\/library$/);
    await expect(show).toBeFocused();
    await page.getByRole("button", { name: "Spines" }).press("Enter");
    await expect(show).toHaveAttribute("aria-current", "location", { timeout: 800 });
    await page.getByRole("button", { name: "Posters" }).press("Enter");
    expect(await page.evaluate(() => scrollY)).toBe(y);
  } finally {
    unblock();
  }
  await expect(page).toHaveURL(/\/library$/);
});

for (const via of ["G L", "Back"]) {
  test(
    "Enter during a warm Library return cannot toggle an episode via " + via,
    async ({ page }) => {
      await openCollection(page, (db) => {
        db.exec(`INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
        (750001,75000,1,1,'Arrival','2020-01-01'),(750002,75000,1,2,'Search','2020-01-02')`);
      });
      await page.locator('a[href="/show/75000"]').press("Enter");
      const tick = page.getByRole("button", { name: /^Mark S01E01 / });
      await tick.press("Enter");
      await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();
      await expect(tick).toBeFocused();

      const pending = deferred<undefined>();
      const release = deferred<undefined>();
      let writes = 0;
      await page.route("**/_serverFn/**", async (route) => {
        const request = route.request();
        if (request.method() === "POST") writes++;
        if (!request.headers()["x-celbound-shelf"]) return route.continue();
        const response = await route.fetch();
        pending.resolve(undefined);
        await release.promise;
        await route.fulfill({ response });
      });
      const db = collection();
      try {
        const watched = db
          .prepare("SELECT watched FROM watch_state WHERE episode_id=750001")
          .pluck();
        expect(watched.get()).toBe(1);
        if (via === "Back") await page.goBack();
        else {
          await page.keyboard.press("g");
          await page.keyboard.press("l");
        }
        await pending.promise;
        await expect(page).toHaveURL(/\/library$/);
        await page.keyboard.press("Enter");
        await page.evaluate(() => new Promise(requestAnimationFrame));
        expect({ writes, watched: watched.get() }).toEqual({ writes: 0, watched: 1 });
      } finally {
        release.resolve(undefined);
        db.close();
        await page.unrouteAll({ behavior: "wait" });
      }
    },
  );
}
