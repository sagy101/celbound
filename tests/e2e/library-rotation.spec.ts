import { expect, test, type Locator } from "@playwright/test";
import { collection } from "./library-fixture";

const portrait = { width: 360, height: 800 };
const landscape = { width: 800, height: 360 };
test.use({
  viewport: portrait,
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  reducedMotion: "reduce",
});

test.beforeEach(async ({ page }) => {
  const db = collection();
  try {
    db.exec(`WITH RECURSIVE ids(n) AS (VALUES(78000) UNION ALL SELECT n+1 FROM ids WHERE n<78119)
        INSERT INTO show SELECT n,'Radio '||n,'Radio '||n,'',NULL,NULL,'Returning Series','2020-01-01',
        '[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01' FROM ids;
        INSERT INTO episode (tmdb_id, show_id, season_number, episode_number, name, air_date)
        SELECT tmdb_id*10,tmdb_id,1,1,'Pilot','2020-02-01' FROM show WHERE tmdb_id BETWEEN 78000 AND 78119;
        UPDATE show SET name = 'Radio 78094 · The Last Passenger on the Midnight Express to the City Beneath the Mountains and Other Stories from the Far Shore' WHERE tmdb_id = 78094;
        INSERT INTO episode (tmdb_id, show_id, season_number, episode_number, name, air_date)
        VALUES (780941,78094,1,2,'The Lighthouse','2020-02-08');
        INSERT INTO watch_state VALUES(780940,1,'2020-02-02','import')`);
  } finally {
    db.close();
  }
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.locator("button").filter({ hasText: "Shortcuts" })).toBeEnabled();
  await page.getByRole("link", { name: "Library", exact: true }).tap();
  await page.getByLabel("Filter by title").fill("Radio 78");
  await page.getByLabel("Sort by").selectOption("name");
});

test.afterEach(() => {
  const db = collection();
  try {
    db.exec("DELETE FROM show WHERE tmdb_id BETWEEN 78000 AND 78119");
  } finally {
    db.close();
  }
});
for (const [input, view] of [
  ["keyboard", "Posters"],
  ["touch", "Posters"],
  ["touch", "Spines"],
  ["keyboard", "Posters to Spines"],
] as const) {
  test(
    input + " in " + view + " stays readable after Back and rotation until the reader scrolls away",
    async ({ page }) => {
      if (input === "keyboard") await page.addStyleTag({ content: "html {font-size:200%}" });
      const spines = page.getByRole("button", { name: "Spines" });
      if (view === "Spines") await spines.tap();
      await page.evaluate(() => document.fonts.ready);
      const link = page.locator('a[href="/show/78097"]');
      const title = link.getByRole("heading");
      await title.evaluate((el) => {
        el.scrollIntoView({ block: "center", behavior: "instant" });
      });
      expect(await page.evaluate(() => scrollY)).toBeGreaterThan(2000);
      if (input === "keyboard") await link.press("Enter");
      else await title.tap();
      await expect(page.getByRole("heading", { name: "Radio 78097", level: 2 })).toBeVisible();
      await page.goBack();
      await expect(link).toBeFocused();
      await expect(link).toHaveAttribute("aria-current", "location");
      // Intersection alone misses titles underneath the sticky toolbar or bottom tabs.
      const readable = (target = title) =>
        target.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return [box.top + 1, box.bottom - 1].every((y) =>
            el.contains(document.elementFromPoint(box.x + box.width / 2, y)),
          );
        });
      await expect.poll(readable).toBe(true);
      const focused = view === "Posters to Spines" ? spines : link;
      if (view === "Posters to Spines") {
        await spines.press("Enter");
        await expect(spines).toHaveAttribute("aria-pressed", "true");
        await expect(link).toHaveAttribute("aria-current", "location");
        await expect.poll(readable).toBe(true);
      }
      for (const size of [landscape, portrait]) {
        await page.setViewportSize(size);
        await expect.poll(readable).toBe(true);
        await expect(focused).toBeFocused();
      }
      if (view !== "Posters") {
        const watch = page.getByRole("button", { name: "Watch S01E01 · Radio 78097" });
        await expect.poll(() => readable(watch)).toBe(true);
      }
      await page.evaluate(() => {
        scrollTo({ top: 700, behavior: "instant" });
      });
      await expect(link).not.toBeInViewport();
      await expect(focused).toBeFocused();
      await page.setViewportSize(landscape);
      // Let the resize handler run before checking a negative condition.
      await page.evaluate(() => new Promise<number>((resolve) => requestAnimationFrame(resolve)));
      await expect(link).not.toBeInViewport();
    },
  );
}
async function atCenter(target: Locator) {
  return target.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
}

for (const cover of ["toolbar", "tabs"]) {
  test(
    "a bookmarked spine fully hidden by the " + cover + " stays away after rotation",
    async ({ page }) => {
      await page.getByRole("button", { name: "Spines" }).tap();
      const link = page.locator('a[href="/show/78097"]');
      await link.tap();
      await expect(page.getByRole("heading", { name: "Radio 78097", level: 2 })).toBeVisible();
      await page.goBack();
      await expect(link).toBeFocused();
      // Leave ten pixels in the viewport, all underneath the sticky chrome.
      await link.evaluate((el, edge) => {
        const box = el.getBoundingClientRect();
        scrollBy({
          top: edge === "toolbar" ? box.bottom - 10 : box.top - innerHeight + 10,
          behavior: "instant",
        });
      }, cover);
      await expect(link).toBeInViewport();
      await expect(link).toBeFocused();
      const covered = await link.evaluate((el, edge) => {
        const box = el.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.x + box.width / 2,
          edge === "toolbar" ? 5 : innerHeight - 5,
        );
        return !!hit?.closest(edge === "toolbar" ? ".library-toolbar" : ".mast");
      }, cover);
      expect(covered).toBe(true);
      await page.setViewportSize(landscape);
      await page.evaluate(() => new Promise<number>((resolve) => requestAnimationFrame(resolve)));
      await expect(link).not.toBeInViewport();
    },
  );
}

for (const action of ["Watch", "Unwatch"]) {
  test(
    "a focused " + action + " on an oversized spine stays actionable on rotation",
    async ({ page }) => {
      await page.addStyleTag({ content: "html {font-size:200%}" });
      await page.getByRole("button", { name: "Spines" }).press("Enter");
      await page.evaluate(() => document.fonts.ready);
      const link = page.locator('a[href="/show/78094"]');
      await link.press("Enter");
      await expect(page.getByRole("heading", { name: /^Radio 78094/, level: 2 })).toBeVisible();
      await page.goBack();
      await expect(link).toBeFocused();
      await page.keyboard.press("Tab");
      if (action === "Unwatch") await page.keyboard.press("Tab");
      const target = page.getByRole("button", {
        name: new RegExp("^" + action + " .*Radio 78094"),
      });
      await expect(target).toBeFocused();
      // Only the action row remains exposed when the link scrolls behind the toolbar.
      const edge = await page
        .locator(".library-toolbar")
        .evaluate((el) => el.getBoundingClientRect().bottom);
      await link.evaluate((el, bottom) => {
        scrollBy({ top: el.getBoundingClientRect().bottom - bottom + 4, behavior: "instant" });
      }, edge);
      await expect.poll(() => atCenter(target)).toBe(true);
      for (const size of [landscape, portrait]) {
        await page.setViewportSize(size);
        await expect(target).toBeFocused();
        await expect.poll(() => atCenter(target)).toBe(true);
      }
    },
  );
}

test("a title focused by Tab without opening a volume survives rotation", async ({ page }) => {
  await page.locator('a[href="/show/78096"]').focus();
  await page.keyboard.press("Tab");
  const link = page.locator('a[href="/show/78097"]');
  const title = link.getByRole("heading");
  await expect(link).toBeFocused();
  await expect(page.getByRole("link", { name: /^Resume at/ })).toHaveCount(0);
  await expect.poll(() => atCenter(title)).toBe(true);
  await page.setViewportSize(landscape);
  await expect(link).toBeFocused();
  await expect.poll(() => atCenter(title)).toBe(true);
  await page.getByRole("button", { name: "Spines" }).tap();
  await expect(link).toHaveAttribute("aria-current", "location");
  await expect(page.getByRole("link", { name: "Resume at Radio 78097" })).toBeAttached();
  await page.setViewportSize(portrait);
  await expect.poll(() => atCenter(title)).toBe(true);
});

async function placeBook(link: Locator, top: number) {
  await link.evaluate(async (el, y) => {
    await document.fonts.ready;
    scrollBy({ top: el.getBoundingClientRect().top - y, behavior: "instant" });
    await new Promise<number>((resolve) => requestAnimationFrame(resolve));
    await new Promise<number>((resolve) => requestAnimationFrame(resolve));
  }, top);
}

for (const position of ["middle", "bottom"] as const) {
  test("Tab to a " + position + " spine keeps its title readable in Posters", async ({ page }) => {
    const link = page.locator('a[href="/show/78076"]');
    const title = link.getByRole("heading");
    const spines = page.getByRole("button", { name: "Spines" });
    // Isolate a hidden caption from a lost selection by bookmarking this same book first.
    if (position === "bottom") await placeBook(link, 188);
    await spines.tap();
    if (position === "bottom") await expect(link).toHaveAttribute("aria-current", "location");
    await placeBook(link, position === "bottom" ? 620 : 260);
    await page.getByRole("button", { name: "Watch S01E01 · Radio 78075" }).focus();
    await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    await expect.poll(() => atCenter(title)).toBe(true);
    const start = await page.evaluate(() => scrollY);

    await page.getByRole("button", { name: "Posters" }).tap();
    await expect(link).toHaveAttribute("aria-current", "location");
    await expect.poll(() => atCenter(title)).toBe(true);
    await spines.tap();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(start);
    await expect.poll(() => atCenter(title)).toBe(true);
  });
}

for (const view of [
  "Posters",
  "partial Posters",
  "Spines",
  "Spines after address bar collapse",
  "scrolled Spines",
] as const) {
  test("rotation preserves the new reading area in " + view, async ({ page }) => {
    const old = page.locator('a[href="/show/78076"]');
    if (view === "scrolled Spines") await placeBook(old, 188);
    if (view.includes("Spines")) await page.getByRole("button", { name: "Spines" }).tap();
    if (view === "scrolled Spines") await expect(old).toHaveAttribute("aria-current", "location");
    if (view === "partial Posters") {
      const bottom = await page.locator(".mast").evaluate((el) => el.getBoundingClientRect().top);
      await placeBook(page.locator('a[href="/show/78026"]'), bottom - 70);
    } else await placeBook(page.locator('a[href="/show/78024"]'), 125);
    if (view === "Spines after address bar collapse") {
      await page.setViewportSize({ ...portrait, height: 840 });
      await page.evaluate(() => new Promise<number>((resolve) => requestAnimationFrame(resolve)));
    }
    await expect(old).not.toBeInViewport();

    // Either column can lead after reflow. Require a readable title from the original screen.
    const readable = () =>
      page.locator("[data-volume] h3").evaluateAll((titles) =>
        titles
          .filter((el) => {
            const box = el.getBoundingClientRect();
            return [box.top + 1, box.bottom - 1].every((y) =>
              el.contains(document.elementFromPoint(box.x + box.width / 2, y)),
            );
          })
          .map((el) => el.textContent),
      );
    const before = await readable();
    expect(before).toContain("Radio 78024");
    for (const size of [landscape, portrait]) {
      await page.setViewportSize(size);
      await expect
        .poll(async () => (await readable()).some((name) => before.includes(name)))
        .toBe(true);
      await expect(old).not.toBeInViewport();
    }
  });
}
