import { expect, test, type Page } from "@playwright/test";
import { collection } from "./library-fixture";
import { markThroughSecondEpisode } from "./mark-through";

function seed(db: ReturnType<typeof collection>, added: string) {
  db.prepare(
    "INSERT INTO show VALUES(683,'Night Train','Night Train','A winter journey.',NULL,NULL,'Returning Series','2020-01-01','[]','[]',NULL,?,?,?)",
  ).run(added, added, added);
  db.exec(`INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
    (6831,683,1,1,'Arrival','2020-01-01'),(6832,683,1,2,'Departure','2020-01-02'),
    (6833,683,1,3,'Return','2020-01-03');
    INSERT INTO watch_state VALUES(6831,1,'2020-01-01','import')`);
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function openShow(page: Page) {
  await page.goto("/show/683");
  await expect(page.locator("button").filter({ hasText: "Shortcuts" })).toBeEnabled();
  await expect(button(page, "Mark S01E02 watched")).toBeEnabled();
}

async function remove(page: Page) {
  await button(page, "Remove show").click();
  await button(page, "Confirm removal").click();
}

const watch = {
  episode: "Mark S01E02 watched",
  season: "Mark all watched · Season 1",
  hero: "Next episode · S01E02 Departure Mark watched",
  spine: "Watch S01E02 · Night Train",
};

for (const action of [
  "remove after re-add",
  "remove after edit",
  "episode",
  "episode after Undo",
  "Undo after Undo",
  "season",
  "through",
  "hero",
  "spine",
] as const) {
  test(
    "a delayed phone command preserves newer desktop progress · " + action,
    async ({ browser, page: desktop, baseURL }) => {
      const pass = process.env.E2E_OWNER_PASSPHRASE;
      if (!pass || !baseURL) throw Error("Requires the test server");
      const phone = await browser.newPage({
        baseURL,
        viewport: { width: 360, height: 800 },
        deviceScaleFactor: 3,
        hasTouch: true,
        isMobile: true,
      });
      const db = collection();
      db.pragma("foreign_keys=ON");
      const membership = () =>
        db.prepare("SELECT added_at FROM show WHERE tmdb_id=683").pluck().get();
      const progress = () =>
        db
          .prepare(
            "SELECT * FROM watch_state WHERE episode_id BETWEEN 6831 AND 6833 ORDER BY episode_id",
          )
          .all();
      let release!: () => void;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      try {
        seed(db, "2025-01-01");
        for (const client of [desktop, phone]) {
          await client.goto("/");
          await client.getByLabel("Passphrase").fill(pass);
          await button(client, "Unlock").click();
          await expect(client.locator("button").filter({ hasText: "Shortcuts" })).toBeEnabled();
          await openShow(client);
        }
        if (action === "Undo after Undo") {
          await button(phone, watch.episode).tap();
          await expect(button(phone, "Undo")).toBeVisible();
          await desktop.reload();
          await expect(desktop.locator(".key-guide")).toBeEnabled();
        }
        if (action === "spine") {
          await phone.getByRole("link", { name: "Library", exact: true }).tap();
          await button(phone, "Spines").tap();
        }

        // Hold the outgoing write, leaving both clients connected to the real server.
        await phone.route("**/_serverFn/**", async (route) => {
          if (route.request().method() === "POST") await hold;
          await route.continue();
        });
        const outgoing = phone.waitForRequest(
          (request) => request.method() === "POST" && request.url().includes("/_serverFn/"),
        );
        const removing = action === "remove after re-add" || action === "remove after edit";
        if (action === "Undo after Undo") await button(phone, "Undo").tap();
        else if (removing) await remove(phone);
        else if (action === "through") await markThroughSecondEpisode(phone, "tap");
        else await button(phone, watch[action === "episode after Undo" ? "episode" : action]).tap();
        const pending = await outgoing;
        if (action === "Undo after Undo") {
          const saved = progress();
          await button(desktop, "Mark S01E02 unwatched").click();
          await button(desktop, "Undo").click();
          await expect.poll(progress).toEqual(saved);
          release();
          await expect(phone.getByText("Kept newer watch changes.")).toBeVisible();
          expect(progress()).toEqual(saved);
          return;
        }
        expect(progress()).toMatchObject([{ episode_id: 6831, watched: 1, source: "import" }]);

        if (action === "remove after re-add") {
          await remove(desktop);
          await expect(desktop).toHaveURL(/\/library$/);
          expect(membership()).toBeUndefined();
          // Stand in for a fresh catalog import without reaching a provider.
          seed(db, "2026-01-01");
          await openShow(desktop);
        }
        await button(desktop, "Mark S01E02 watched").click();
        await expect(button(desktop, "Mark S01E02 unwatched")).toBeEnabled();
        if (action === "episode after Undo") {
          await button(desktop, "Undo").click();
          await expect.poll(progress).toHaveLength(1);
        } else if (!removing) {
          await button(desktop, "Mark S01E02 unwatched").click();
          await expect(button(desktop, "Mark S01E02 watched")).toBeEnabled();
        }
        const newer = progress();
        if (action !== "episode after Undo")
          expect(newer).toMatchObject([
            { episode_id: 6831, watched: 1, source: "import" },
            { episode_id: 6832, watched: removing ? 1 : 0, source: "manual" },
          ]);
        const response = phone.waitForResponse((result) => result.request() === pending);
        release();
        expect((await response).status()).toBe(200);
        expect(membership()).toBe(action === "remove after re-add" ? "2026-01-01" : "2025-01-01");
        expect(progress()).toEqual(newer);
        await expect(
          phone.getByText(action === "spine" ? "Progress changed." : "This show changed."),
        ).toBeVisible();
        await expect(button(phone, "Undo")).toHaveCount(0);
      } finally {
        release();
        await phone.close();
        db.prepare("DELETE FROM show WHERE tmdb_id=683").run();
        db.close();
      }
    },
  );
}

for (const scope of ["episode", "season"] as const) {
  test(
    "releasing Space after a foreground update preserves another tab’s mark · " + scope,
    async ({ page }) => {
      await heldSpace(page, scope);
    },
  );
}

async function heldSpace(page: Page, scope: "episode" | "season") {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires the test server");
  const db = collection();
  db.pragma("foreign_keys=ON");
  try {
    seed(db, "2025-01-01");
    await page.goto("/");
    await page.getByLabel("Passphrase").fill(pass);
    await button(page, "Unlock").click();
    await expect(page.locator("button").filter({ hasText: "Shortcuts" })).toBeEnabled();
    await openShow(page);
    const second = await page.context().newPage();
    await openShow(second);
    const watched = "Mark S01E02 unwatched";
    let writes = 0;
    const season = "Mark all unwatched · Season 1";
    const target = button(page, scope === "season" ? season : watch.episode);
    await target.focus();
    await page.keyboard.down("Space");
    await button(second, watch.episode).click();
    await expect(button(second, watched)).toBeEnabled();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(button(page, watched)).toBeEnabled();
    const held = button(page, scope === "season" ? season : watched);
    await expect(held).toBeFocused();
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/_serverFn/")) writes++;
    });
    await page.keyboard.up("Space");
    // Wait through the next paint so a release-triggered optimistic toggle would be visible.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => {
            resolve();
          }),
        ),
    );
    expect.soft(writes).toBe(0);
    await expect(held).toBeFocused();
    expect(db.prepare("SELECT watched FROM watch_state WHERE episode_id=6832").pluck().get()).toBe(
      1,
    );
    // A fresh key press must still reach the same control and submit exactly once.
    await page.keyboard.press("Space");
    await expect(button(page, watch.episode)).toBeEnabled();
    expect(writes).toBe(1);
    expect(db.prepare("SELECT watched FROM watch_state WHERE episode_id=6832").pluck().get()).toBe(
      0,
    );
    if (scope === "season") {
      await button(page, "Undo").click();
      await expect(page.getByText("2 / 3 watched", { exact: true })).toBeVisible();
      expect(
        db
          .prepare(
            "SELECT episode_id FROM watch_state WHERE episode_id BETWEEN 6831 AND 6833 AND watched = 1 ORDER BY episode_id",
          )
          .pluck()
          .all(),
      ).toEqual([6831, 6832]);
    }
  } finally {
    db.prepare("DELETE FROM show WHERE tmdb_id=683").run();
    db.close();
  }
}
