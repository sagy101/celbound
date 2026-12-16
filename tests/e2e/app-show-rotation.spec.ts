import { expect, test, type Locator } from "@playwright/test";
import { deferred } from "../../src/tests/deferred";
import { clearCollection, drainPageRoutes, openCollection } from "./library-fixture";

test.use({
  viewport: { width: 360, height: 800 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: "reduce",
});
test.afterEach(drainPageRoutes);
test.afterEach(clearCollection);

async function expectClear(tick: Locator) {
  await expect(tick).toBeFocused();
  await expect
    .poll(() =>
      tick.evaluate((el) => {
        const stack = document.querySelector(".undo-toast");
        if (!stack) throw Error("Missing receipts");
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        return (
          el.matches(":focus-visible") &&
          ring > 0 &&
          box.top >= ring &&
          box.bottom + ring <= stack.getBoundingClientRect().top &&
          [box.top + 1, box.bottom - 1].every((y) =>
            el.contains(document.elementFromPoint(box.x + box.width / 2, y)),
          )
        );
      }),
    )
    .toBe(true);
}

for (const turn of ["during save", "before Undo", "before Escape", "near the end"] as const) {
  test("keyboard guide focus survives rotation " + turn, async ({ page }) => {
    const nearEnd = turn === "near the end";
    await openCollection(page, (db) => {
      db.exec(`UPDATE show SET name=name || ' and a long walk through the snowy city' WHERE tmdb_id=75000;
        WITH RECURSIVE episodes(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM episodes WHERE n<40)
        INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
        SELECT tmdb_id*100+n,tmdb_id,1,n,'Lantern '||n,'2020-01-01' FROM show, episodes
        WHERE tmdb_id=75001 OR (tmdb_id=75000 AND n<=3)`);
    });
    if (turn !== "before Undo") await page.addStyleTag({ content: "html {font-size:200%}" });
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await page.locator('a[href="/show/75000"]').press("Enter");
    await page.getByRole("button", { name: "Mark S01E01 watched" }).press("Enter");
    await expect(undo).toBeEnabled();
    await page.getByRole("link", { name: "Library", exact: true }).press("Enter");
    await page.locator('a[href="/show/75001"]').press("Enter");

    const tick = page.getByRole("button", { name: nearEnd ? /^Mark S01E01 / : /^Mark S01E22 / });
    await tick.focus();
    await page.evaluate(() => document.fonts.ready);
    await tick.evaluate((el) => {
      const stack = document.querySelector(".undo-toast");
      if (!stack) throw Error("Missing first receipt");
      window.scrollBy({
        top: Math.ceil(el.getBoundingClientRect().bottom - stack.getBoundingClientRect().top) + 10,
        behavior: "instant",
      });
    });
    await expectClear(tick);

    const landscape = nearEnd ? { width: 844, height: 390 } : { width: 800, height: 360 };
    if (turn === "during save") {
      const hold = deferred<undefined>();
      const sent = deferred<undefined>();
      await page.route("**/_serverFn/**", async (route) => {
        if (route.request().method() === "POST") {
          sent.resolve(undefined);
          await hold.promise;
        }
        await route.continue();
      });
      try {
        await page.keyboard.press("Enter");
        await sent.promise;
        await expect(tick).toBeDisabled();
        await page.setViewportSize(landscape);
        await page.evaluate(() => new Promise(requestAnimationFrame));
      } finally {
        hold.resolve(undefined);
      }
    } else await page.keyboard.press("Enter");
    await expect(undo).toHaveCount(2);
    await expect(tick).toHaveAttribute("aria-pressed", "true");
    await expectClear(tick);

    for (const button of [undo.first(), undo.last()]) {
      await page.keyboard.press("g");
      await page.keyboard.press("z");
      await expect(button).toBeFocused();
    }
    if (turn !== "during save") await page.setViewportSize(landscape);
    await expect(undo.last()).toBeFocused();
    await expect(undo.last()).toHaveAccessibleDescription(/Winter volume 001/);
    if (nearEnd) {
      // Undo changes the cover height while the browser anchors the end of the guide.
      await page.evaluate(() => {
        window.scrollTo({
          top: document.documentElement.scrollHeight - innerHeight - 5,
          behavior: "instant",
        });
      });
      expect(await tick.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThan(0);
    }
    if (turn === "before Escape") {
      // Leave the top of the episode button visible but its lower edge behind the stack.
      const overlap = await tick.evaluate((el) => {
        const stack = document.querySelector(".undo-toast");
        if (!stack) throw Error("Missing receipts");
        const top = stack.getBoundingClientRect().top;
        window.scrollBy({ top: el.getBoundingClientRect().bottom - top - 10, behavior: "instant" });
        const box = el.getBoundingClientRect();
        const centerX = box.left + box.width / 2;
        const center = document.elementFromPoint(centerX, box.top + box.height / 2);
        const edge = document.elementFromPoint(centerX, box.bottom - 1);
        return {
          clear: el.contains(center),
          covered: stack.contains(edge),
          scroll: window.scrollY,
        };
      });
      expect(overlap.clear).toBe(true);
      expect(overlap.covered).toBe(true);
      await page.keyboard.press("Escape");
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
      expect(await page.evaluate(() => window.scrollY)).toBe(overlap.scroll);
      await expect(tick).toHaveAttribute("aria-pressed", "true");
      return;
    }
    await page.keyboard.press("Enter");
    await expect(page.getByText(/Watch history restored/)).toBeAttached();
    await expect(undo).toHaveAccessibleDescription(/Winter volume 000/);
    await expect(tick).toHaveAttribute("aria-pressed", "false");
    await expectClear(tick);
  });
}
