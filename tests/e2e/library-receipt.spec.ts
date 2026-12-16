import { expect, test, type Locator, type Page } from "@playwright/test";
import { clearCollection, openCollection } from "./library-fixture";

test.use({
  viewport: { width: 800, height: 360 },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 3,
  reducedMotion: "reduce",
});

test.afterEach(clearCollection);

async function exposed(control: Locator) {
  await expect(control).toBeFocused();
  expect(
    await control.evaluate((element) => {
      const title = element.querySelector("h3");
      const labels = title ? [title] : [...element.querySelectorAll("span, b")];
      return (
        labels.length > 0 &&
        labels.every((label) => {
          const box = label.getBoundingClientRect();
          const x = box.left + box.width / 2;
          return [box.top + 1, box.bottom - 1].every((y) =>
            element.contains(document.elementFromPoint(x, y)),
          );
        })
      );
    }),
  ).toBe(true);
}

async function saveFromKeyboard(page: Page) {
  await openCollection(page, (db) => {
    db.exec(`UPDATE show SET name='Winter volume 000 · The Last Passenger on the Midnight Express to the City Beneath the Mountains and Other Stories from the Far Shore' WHERE tmdb_id=75000;
      INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
        (750001,75000,1,1,'Arrival','2020-01-01'),(750002,75000,1,2,'Search','2020-01-02'),
        (750003,75000,1,3,'Departure','2020-01-03'),(750011,75001,1,1,'Train','2020-01-01'),
        (750012,75001,1,2,'Outbound','2020-01-02');
      INSERT INTO watch_state VALUES(750001,1,'2020-01-02','import')`);
  });
  await page.getByLabel("Show status").selectOption("all");
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await page.getByRole("button", { name: "Spines" }).tap();
  await page.getByLabel("Sort by").focus();
  await page.keyboard.press("Tab");
  const first = page.locator('a[href="/show/75000"]');
  await expect(first).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/show\/75000$/);
  await page.goBack();
  await expect(first).toBeFocused();
  await page.keyboard.press("Tab");
  await exposed(page.getByRole("button", { name: /^Watch S01E02/ }));
  await page.keyboard.press("Enter");
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeVisible();
  await exposed(page.getByRole("button", { name: /^Watch S01E03/ }));
  return undo;
}

test("immediate keyboard Undo returns to Watch after the receipt moved the shelf", async ({
  page,
}) => {
  const undo = await saveFromKeyboard(page);
  await undo.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Watch history restored")).toBeVisible();
  await exposed(page.getByRole("button", { name: /^Watch S01E02/ }));
});

test("keyboard Undo respects a reader who scrolled past the saved book", async ({ page }) => {
  const undo = await saveFromKeyboard(page);
  await page.evaluate(() => {
    window.scrollBy({ top: 500, behavior: "instant" });
  });
  const offset = await page.evaluate(() => window.scrollY);
  await undo.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Watch history restored")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Watch S01E02/ })).not.toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(offset);
});

test("the next keyboard action remains visible while a long Library receipt offers Undo", async ({
  page,
}) => {
  const undo = await saveFromKeyboard(page);
  await page.keyboard.press("Tab");
  await exposed(page.getByRole("button", { name: /^Unwatch S01E02/ }));
  await page.keyboard.press("Tab");
  await exposed(page.locator('a[href="/show/75001"]'));
  await page.keyboard.press("Tab");
  await exposed(page.getByRole("button", { name: /^Watch S01E01 · Winter volume 001/ }));
  const receipt = page.getByRole("status").filter({ hasText: "S01E02 watched" });
  await expect(receipt).toContainText("Far Shore");
  expect(
    await receipt.evaluate((element) => {
      const text = element.lastChild;
      const start = text?.textContent?.indexOf("S01E02 watched") ?? -1;
      if (!text || start < 0) return false;
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, start + "S01E02 watched".length);
      const box = range.getBoundingClientRect();
      return element.contains(
        document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
      );
    }),
  ).toBe(true);
  const stamp = receipt.locator("svg");
  const bounds = await stamp.evaluate((icon) => ({
    bottom: icon.getBoundingClientRect().bottom,
    edge: icon.closest(".undo-toast")?.getBoundingClientRect().bottom ?? 0,
  }));
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.edge);
  await undo.tap();
  await expect(page.getByRole("button", { name: /^Watch S01E02/ })).toBeEnabled();
});

for (const scale of [1, 2]) {
  test(`last Watching spine keeps Undo and the restored Watch in view at ${String(scale)}× zoom`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await openCollection(page, (db) => {
      db.exec(`INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
        (750001,75000,1,1,'Arrival','2020-01-01'),(750002,75000,1,2,'Search','2020-01-02');
        INSERT INTO watch_state VALUES(750001,1,'2020-01-02','manual')`);
    });
    await page.getByLabel("Show status").selectOption("watching");
    await page.getByRole("button", { name: "Spines" }).tap();
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: scale });
    await expect.poll(() => page.evaluate(() => visualViewport?.scale)).toBe(scale);
    await page.getByLabel("Sort by").focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    const watch = page.getByRole("button", { name: /^Watch S01E02/ });
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await expect(watch).toBeFocused();
    const top = await page.evaluate(() => scrollY);
    for (const control of [undo, watch]) {
      await page.keyboard.press("Enter");
      await expect(control).toBeFocused();
      await expect
        .poll(
          () =>
            control.evaluate((el) => {
              const view = visualViewport;
              const box = el.getBoundingClientRect();
              return (
                view &&
                el.matches(":focus-visible") &&
                box.left >= view.offsetLeft &&
                box.right <= view.offsetLeft + view.width &&
                box.top >= view.offsetTop &&
                box.bottom <= view.offsetTop + view.height
              );
            }),
          { timeout: 1000, message: control === undo ? "Reveal Undo" : "Reveal restored Watch" },
        )
        .toBe(true);
      expect(await page.evaluate(() => visualViewport?.scale)).toBe(scale);
      if (scale === 1) expect(await page.evaluate(() => scrollY)).toBe(top);
    }
    await session.detach();
  });
}
