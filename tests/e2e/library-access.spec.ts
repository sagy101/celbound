import { expect, test } from "@playwright/test";
import { clearCollection, collection, openCollection } from "./library-fixture";

test.use({ viewport: { width: 360, height: 800 }, reducedMotion: "reduce" });
test.afterEach(clearCollection);

test("turning deep in the Library restores all titles and actions to the accessibility tree", async ({
  page,
}) => {
  await openCollection(page, (db) => {
    db.exec(`INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
      SELECT tmdb_id*10+1,tmdb_id,1,1,'Train','2020-01-01' FROM show WHERE tmdb_id BETWEEN 75000 AND 75119`);
  });
  await page.getByLabel("Show status").selectOption("all");
  const titles = page.locator("[data-volume] h3");
  await expect(titles).toHaveCount(120);
  const expected = await titles.allTextContents();
  const session = await page.context().newCDPSession(page);
  await session.send("Accessibility.enable");
  async function exposed() {
    const { nodes } = await session.send("Accessibility.getFullAXTree");
    const headings: string[] = [];
    let links = 0,
      actions = 0;
    for (const node of nodes) {
      if (node.ignored || typeof node.name?.value !== "string") continue;
      const name = node.name.value;
      if (!name.includes("Winter volume")) continue;
      if (node.role?.value === "heading") headings.push(name);
      if (node.role?.value === "link" && !name.startsWith("Resume at")) links++;
      if (node.role?.value === "button" && name.startsWith("Watch ")) actions++;
    }
    return { headings, links, actions };
  }
  await expect.poll(exposed).toEqual({ headings: expected, links: 120, actions: 0 });
  const book = page.locator("[data-volume]").nth(106);
  await book.evaluate((row) => {
    window.scrollBy({ top: row.getBoundingClientRect().top - 200, behavior: "instant" });
  });
  for (const name of ["Spines", "Posters", "Spines"]) {
    const control = page.getByRole("button", { name, exact: true });
    await control.click();
    await expect(control).toHaveAttribute("aria-pressed", "true");
    await expect(book.getByRole("link")).toHaveAttribute("aria-current", "location");
    const top = await book.evaluate((row) => row.getBoundingClientRect().top);
    await expect
      .poll(exposed, { timeout: 2000 })
      .toEqual({ headings: expected, links: 120, actions: name === "Spines" ? 120 : 0 });
    await expect(control).toBeFocused();
    await expect(book).toBeInViewport();
    expect(await book.evaluate((row) => row.getBoundingClientRect().top)).toBeCloseTo(top, 1);
  }
});

test("the shelf distinguishes remakes across posters, spines and filters", async ({ page }) => {
  await openCollection(page, (db) => {
    db.exec(`UPDATE show SET name='Winter volume',first_air_date=CASE tmdb_id WHEN 75000 THEN '1984-04-11' ELSE '2026-10-21' END
      WHERE tmdb_id IN (75000,75001);
      INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
      SELECT tmdb_id*10+1,tmdb_id,1,1,'Train','2020-01-01' FROM show WHERE tmdb_id IN (75000,75001)`);
  });
  await page.getByLabel("Show status").selectOption("all");
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  const earlier = "Winter volume (1984)";
  const later = "Winter volume (2026)";
  await expect(page.getByRole("heading", { name: earlier })).toBeVisible({ timeout: 1200 });
  await expect(page.getByRole("heading", { name: later })).toBeVisible();
  await page.getByRole("button", { name: "Spines", exact: true }).click();
  await page.getByLabel("Filter by title").fill("Winter volume 000");
  const old = page.locator("[data-volume]");
  await expect(old).toHaveCount(1);
  await expect(old.getByRole("link")).toHaveAttribute("href", "/show/75000");
  await expect(old.getByRole("heading")).toHaveText(earlier);
  await expect(old.getByRole("button", { name: "Watch S01E01 · " + earlier })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("a literal year title keeps its own Watch target beside a dated remake", async ({ page }) => {
  await openCollection(page, (db) => {
    db.exec(`UPDATE show SET name='Winter volume',first_air_date=CASE tmdb_id WHEN 75000 THEN '1984-04-11' ELSE '2026-10-21' END
     WHERE tmdb_id IN (75000,75001);
     UPDATE show SET name='Winter volume (1984)' WHERE tmdb_id=75002;
     INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
     SELECT tmdb_id*10+1,tmdb_id,1,1,'Train','2020-01-01' FROM show WHERE tmdb_id BETWEEN 75000 AND 75002`);
  });
  await page.getByLabel("Show status").selectOption("all");
  await page.getByRole("button", { name: "Spines", exact: true }).click();
  const prefix = "Watch S01E01 · Winter volume ";
  await expect(page.getByRole("button", { name: prefix + "(1984)", exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: prefix + "(1984-04-11)", exact: true }).click();
  const db = collection();
  try {
    await expect
      .poll(() =>
        db
          .prepare(
            "SELECT episode_id FROM watch_state WHERE episode_id BETWEEN 750001 AND 750021 AND watched=1",
          )
          .all(),
      )
      .toEqual([{ episode_id: 750001 }]);
  } finally {
    db.close();
  }
});
