import { expect, type BrowserContext, type Page } from "@playwright/test";
import Database from "better-sqlite3";
import { basename, join } from "node:path";

export function collection() {
  const dir = process.env.DATA_DIR;
  if (!dir || !basename(dir).startsWith("tracktv-auth-test-"))
    throw Error("Requires isolated browser test database");
  return new Database(join(dir, "tracktv.sqlite"), { fileMustExist: true });
}

export async function openCollection(page: Page, prepare?: (db: Database.Database) => void) {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  const db = collection();
  try {
    const insert = db.prepare(
      `INSERT INTO show VALUES(?,?,?,'A winter train.',NULL,NULL,'Returning Series','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01')`,
    );
    db.transaction(() => {
      for (let i = 0; i < 120; i++) {
        const name = "Winter volume " + String(i).padStart(3, "0");
        insert.run(75000 + i, name, name);
      }
      prepare?.(db);
    })();
  } finally {
    db.close();
  }
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.locator("button").filter({ hasText: "Shortcuts" })).toBeEnabled();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await page.getByLabel("Filter by title").fill("Winter volume");
  await page.getByLabel("Show status").selectOption("plan");
  await page.getByLabel("Sort by").selectOption("name");
  await page.evaluate(() => document.fonts.ready);
}

export function clearCollection() {
  const db = collection();
  try {
    db.prepare("DELETE FROM show WHERE tmdb_id BETWEEN 75000 AND 75119").run();
  } finally {
    db.close();
  }
}

export async function openSpines(page: Page, titles = "short") {
  await openCollection(page, (db) => {
    if (titles === "long")
      db.exec(
        "UPDATE show SET name=name || ' and a long walk through the snowy city' WHERE tmdb_id IN (75118,75119)",
      );
    if (titles === "uneven")
      db.prepare("UPDATE show SET name=name || ? WHERE tmdb_id=75118").run(
        " and a long walk through the snowy city".repeat(12),
      );
    db.exec(`INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
      SELECT tmdb_id*10+1,tmdb_id,1,1,'Train','2020-01-01' FROM show WHERE tmdb_id BETWEEN 75000 AND 75119;
      INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
      SELECT tmdb_id*10+2,tmdb_id,1,2,'Outbound','2020-01-02' FROM show WHERE tmdb_id BETWEEN 75000 AND 75119;
      INSERT INTO watch_state SELECT tmdb_id*10+1,1,'2020-01-02','manual' FROM show WHERE tmdb_id BETWEEN 75000 AND 75119`);
  });
  await page.getByLabel("Show status").selectOption("all");
  await page.getByLabel("Sort by").selectOption("recent");
  await page.getByRole("button", { name: "Spines" }).click();
}

// Keep actual saved preferences and library matches. Simulate only catalog availability.
export async function enableCatalogFixture(page: Page) {
  await page.route("**/_serverFn/**", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const body = (await response.text()).replace('"tmdb-missing"', '"tmdb-configured"');
    await route.fulfill({ response, body });
  });
}

// A settings reload can leave a catalog response in flight on a second tab.
// Let each page finish reading its own responses before context teardown.
export async function drainPageRoutes({ context }: { context: BrowserContext }) {
  await Promise.all(context.pages().map((page) => page.unrouteAll({ behavior: "wait" })));
}
