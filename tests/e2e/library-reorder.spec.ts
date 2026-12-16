import { expect, test, type Page } from "@playwright/test";
import { clearCollection, openCollection, openSpines } from "./library-fixture";

test.use({ viewport: { width: 360, height: 800 }, reducedMotion: "reduce" });
test.afterEach(clearCollection);

for (const position of ["center", "above the tabs"]) {
  test(
    "keyboard Watch and Undo keep the shelf slot " +
      position +
      " when Recent activity moves a volume",
    async ({ page }) => {
      await openSpines(page);
      const volumes = page.locator("[data-volume]");
      const slot = volumes.nth(40);
      const original = await slot.getAttribute("data-volume");
      const watch = slot.getByRole("button", { name: /^Watch / });
      await watch.evaluate((button) => {
        button.scrollIntoView({ block: "center", behavior: "instant" });
      });
      await watch.focus();
      if (position === "above the tabs") {
        const visible = await watch.evaluate((button) => {
          window.scrollBy({ top: button.getBoundingClientRect().top - 677, behavior: "instant" });
          const box = button.getBoundingClientRect();
          return button.contains(
            document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
          );
        });
        expect(visible).toBe(true);
      }
      await page.keyboard.press("Enter");
      await expect(volumes.first()).toHaveAttribute("data-volume", String(original));
      await expect(slot.getByRole("link")).toBeFocused();
      const title = slot.getByRole("heading");
      await expect
        .poll(() =>
          title.evaluate((el) => {
            const box = el.getBoundingClientRect();
            return el.contains(
              document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
            );
          }),
        )
        .toBe(true);
      await page.getByRole("button", { name: "Undo", exact: true }).press("Enter");
      await expect(slot).toHaveAttribute("data-volume", String(original));
      await expect(slot.getByRole("link")).toBeFocused();
    },
  );
}

test("dragging to the last book during a shelf turn stays at the end with enlarged type", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openCollection(page);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  for (const name of ["Spines", "Posters"]) {
    await page
      .locator("[data-volume]")
      .nth(12)
      .evaluate((tile) => {
        window.scrollBy({ top: tile.getBoundingClientRect().top - 220, behavior: "instant" });
      });
    const gap = await page.getByRole("button", { name, exact: true }).evaluate(async (button) => {
      if (!(button instanceof HTMLButtonElement)) throw Error("Missing layout control");
      button.focus({ preventScroll: true });
      button.click();
      await new Promise(requestAnimationFrame);
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      for (let i = 0; i < 12; i++) await new Promise(requestAnimationFrame);
      return document.documentElement.scrollHeight - innerHeight - scrollY;
    });
    expect(Math.abs(gap), name).toBeLessThanOrEqual(1);
  }
});

test("a shorter saving notice keeps keyboard focus at the last spine across repeated saves", async ({
  page,
}) => {
  await openSpines(page);
  const volumes = page.locator("[data-volume]");
  const last = volumes.last();
  const id = await last.getAttribute("data-volume");
  const link = last.getByRole("link");
  for (let attempt = 0; attempt < 2; attempt++) {
    // The second visit starts with the previous confirmation still on screen.
    await link.evaluate((el) => {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      el.focus({ preventScroll: true });
    });
    await page.keyboard.press("Tab");
    await expect(last.getByRole("button", { name: /^Watch / })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(volumes.first()).toHaveAttribute("data-volume", String(id));
    await expect(link).toBeFocused({ timeout: 1500 });
    await page.getByRole("button", { name: "Undo", exact: true }).press("Enter");
    await expect(last).toHaveAttribute("data-volume", String(id));
    await expect(link).toBeFocused({ timeout: 1500 });
    await expect(page.getByText("Watch history restored")).toBeVisible();
  }
});

for (const size of ["short", "long", "uneven"])
  test(
    "tabbing to Undo restores the final spine with " + size + " titles in landscape",
    async ({ page }) => {
      await page.setViewportSize({ width: 800, height: 360 });
      await openSpines(page, size);
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      const last = page.locator("[data-volume]").last();
      const title = last.getByRole("link");
      const id = await last.getAttribute("data-volume");
      await title.evaluate((el) => {
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
        el.focus({ preventScroll: true });
      });
      await page.keyboard.press("Tab");
      await expect(last.getByRole("button", { name: /^Watch / })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(last).not.toHaveAttribute("data-volume", String(id));
      await expect(title).toBeFocused();
      for (const name of [/^Watch /, /^Unwatch /]) {
        await page.keyboard.press("Tab");
        await expect(last.getByRole("button", { name })).toBeFocused();
      }
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(last).toHaveAttribute("data-volume", String(id));
      await expect(title).toBeFocused({ timeout: 1500 });
      await page.keyboard.press("Tab");
      await expect(last.getByRole("button", { name: /^Watch / })).toBeFocused();
    },
  );

test("G then Z reaches Undo from mid-shelf without changing progress or losing the book", async ({
  page,
}) => {
  await openSpines(page);
  const volumes = page.locator("[data-volume]");
  const slot = volumes.nth(45);
  const id = await slot.getAttribute("data-volume");
  const title = slot.getByRole("link");
  const watch = slot.getByRole("button", { name: /^Watch / });
  await watch.evaluate((el) => {
    el.scrollIntoView({ block: "center", behavior: "instant" });
  });
  await watch.focus();
  await page.keyboard.press("Enter");
  await expect(volumes.first()).toHaveAttribute("data-volume", String(id));
  await expect(title).toBeFocused();
  const top = await page.evaluate(() => window.scrollY);
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await page.keyboard.press("z");
  await expect(title).toBeFocused();
  await focusUndo(page);
  await expect(undo).toBeFocused({ timeout: 1000 });
  await expect(volumes.first()).toHaveAttribute("data-volume", String(id));
  expect(await page.evaluate(() => window.scrollY)).toBe(top);
  await page.keyboard.press("Escape");
  await expect(title).toBeFocused();
  await title.evaluate((link) => {
    link.blur();
  });
  await focusUndo(page);
  await expect(undo).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(undo).not.toBeFocused({ timeout: 800 });
  await title.focus();
  await focusUndo(page);
  await page.keyboard.press("Enter");
  await expect(slot).toHaveAttribute("data-volume", String(id));
  await expect(title).toBeFocused();
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog")).toContainText("G Z");
});

test("Escape from Undo returns to a tall spine's readable Watch action", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 360 });
  await openSpines(page, "uneven");
  const volumes = page.locator("[data-volume]");
  await page
    .locator('[data-volume="75119"]')
    .getByRole("button", { name: /^Watch / })
    .press("Enter");
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeVisible();
  const book = page.locator('[data-volume="75118"]');
  await book.getByRole("link").press("Tab");
  const watch = book.getByRole("button", { name: /^Watch / });
  await expect(watch).toBeFocused();
  for (const beside of [false, true]) {
    await focusUndo(page);
    await expect(undo).toBeFocused();
    const place = await watch.evaluate((button, move) => {
      const range = document.createRange();
      range.selectNodeContents(button);
      const stack = document.querySelector(".undo-toast")?.getBoundingClientRect();
      if (!stack) throw Error("Missing receipt");
      // The episode can sit below the receipt's top while remaining clear to its right.
      if (move)
        window.scrollBy({
          top: range.getBoundingClientRect().bottom - stack.top - 7,
          behavior: "instant",
        });
      const text = range.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      const hit = (y: number) =>
        button.contains(document.elementFromPoint(box.left + box.width / 2, y));
      return {
        readable: hit(text.top + 1) && hit(text.bottom - 1),
        clipped: !hit(box.top + 1) || !hit(box.bottom - 1),
        beside: text.left > stack.right && text.bottom > stack.top,
        top: window.scrollY,
      };
    }, beside);
    expect(place.readable).toBe(true);
    expect(beside ? place.beside : place.clipped).toBe(true);
    await page.keyboard.press("Escape");
    await expect(watch).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(place.top);
  }
  await page.keyboard.press("Enter");
  await expect(volumes.first()).toHaveAttribute("data-volume", "75118");
});

async function saveThreeSpines(page: Page) {
  await openSpines(page);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  const volumes = page.locator("[data-volume]");
  for (const position of [40, 45, 50]) {
    const volume = volumes.nth(position);
    const title = volume.getByRole("link");
    const id = await volume.getAttribute("data-volume");
    await title.evaluate((link) => {
      link.scrollIntoView({ block: "center", behavior: "instant" });
      link.focus({ preventScroll: true });
    });
    await page.keyboard.press("Tab");
    await expect(volume.getByRole("button", { name: /^Watch / })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(volumes.first()).toHaveAttribute("data-volume", String(id));
    await expect(title).toBeFocused();
  }
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toHaveCount(3);
  return { undo, slot: volumes.nth(50), latest: await volumes.first().getAttribute("data-volume") };
}

async function focusUndo(page: Page) {
  await page.keyboard.press("g");
  await page.keyboard.press("z");
}

test("G Z reveals the whole selected receipt in a stack with enlarged text", async ({ page }) => {
  const { undo } = await saveThreeSpines(page);
  const top = await page.evaluate(() => window.scrollY);
  for (const index of [0, 1, 2, 0]) {
    await focusUndo(page);
    const button = undo.nth(index);
    await expect(button).toBeFocused();
    const visible = await button.evaluate((el) => {
      const row = el.closest('[role="group"]');
      const panel = row?.parentElement?.getBoundingClientRect();
      const caption = row?.querySelector('[role="status"]')?.getBoundingClientRect();
      if (!panel || !caption) throw Error("Missing receipt");
      return caption.top >= panel.top && caption.bottom <= panel.bottom;
    });
    expect(visible).toBe(true);
    expect(await page.evaluate(() => window.scrollY)).toBe(top);
  }
});

test("Escape from stacked Undo keeps the shelf position and the next keyboard restore", async ({
  page,
}) => {
  const { undo, slot, latest } = await saveThreeSpines(page);
  const title = slot.getByRole("link");
  const top = await page.evaluate(() => window.scrollY);
  await focusUndo(page);
  await expect(undo.first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(title).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(top);
  for (let index = 0; index < 3; index++) await focusUndo(page);
  await expect(undo.last()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(slot).toHaveAttribute("data-volume", String(latest));
  await expect(title).toBeFocused();
});

test("Shift+Tab from Undo still reveals the final spine command", async ({ page }) => {
  const { undo } = await saveThreeSpines(page);
  await focusUndo(page);
  await expect(undo.first()).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  const command = page
    .locator("[data-volume]")
    .last()
    .getByRole("button", { name: /^Unwatch / });
  await expect(command).toBeFocused();
  expect(
    await command.evaluate((button) => {
      const box = button.getBoundingClientRect();
      return button.contains(
        document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
      );
    }),
  ).toBe(true);
  await page.keyboard.press("Tab");
  await expect(undo.first()).toBeFocused();
});

for (const width of [360, 1440]) {
  test(
    "keyboard Unwatch and Undo survive the last status divider at " + String(width),
    async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await openCollection(page, (db) => {
        db.exec(`UPDATE show SET tmdb_status='Ended', name = 'Last train ' || tmdb_id WHERE tmdb_id IN(75000,75001);
        INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
          SELECT tmdb_id*10+1,tmdb_id,1,1,'Train','2020-01-01' FROM show WHERE tmdb_id IN(75000,75001);
        INSERT INTO watch_state VALUES(750011,1,'2020-01-02','manual')`);
      });
      await page.getByLabel("Filter by title").fill("Last train");
      await page.getByLabel("Show status").selectOption("all");
      await page.getByLabel("Sort by").selectOption("status");
      await page.getByRole("button", { name: "Spines" }).click();
      const title = page.getByRole("link", { name: /Last train 75001/ });
      const unwatch = page.getByRole("button", { name: "Unwatch S01E01 · Last train 75001" });
      const watch = page.getByRole("button", {
        name: "Watch S01E01 · Last train 75001",
        exact: true,
      });
      const dividers = page.locator(".shelf-divider");
      await expect(dividers).toHaveCount(2);
      await expect(page.getByRole("heading", { name: "Completed 1", exact: true })).toBeVisible();
      await unwatch.press("Enter");
      await expect(dividers).toHaveCount(0);
      await expect(title).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(watch).toBeFocused();
      await page.getByRole("button", { name: "Undo", exact: true }).press("Enter");
      await expect(dividers).toHaveCount(2);
      await expect(title).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(unwatch).toBeFocused();
    },
  );
}
