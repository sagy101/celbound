import { expect, test, type Page } from "@playwright/test";
import { collection } from "./library-fixture";

async function signIn(page: Page) {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires the test server");
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.locator("button").filter({ hasText: "Shortcuts" })).toBeEnabled();
}

for (const delay of ["outgoing", "lost response"] as const) {
  test(
    "a delayed phone Watch preserves a newer desktop correction · " + delay,
    async ({ browser, page: desktop, baseURL }) => {
      if (!baseURL) throw Error("Requires the test server");
      const db = collection();
      const mobile = await browser.newContext({
        baseURL,
        viewport: { width: 360, height: 800 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        reducedMotion: delay === "outgoing" ? "no-preference" : "reduce",
      });
      let release!: () => void;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      try {
        db.exec(`INSERT INTO show VALUES(682,'Blue Pier','Blue Pier','A harbor.',NULL,NULL,'Returning Series','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
      INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
      (6821,682,1,1,'Sails','2020-01-01'),(6822,682,1,2,'Harbor','2020-01-02'),(6823,682,1,3,'Light','2020-01-03');
      INSERT INTO watch_state VALUES(6821,1,'2020-01-01','import')`);
        const phone = await mobile.newPage();
        await signIn(desktop);
        await signIn(phone);
        const episode = phone.getByRole("button", {
          name: "Mark Blue Pier season 1 episode 2 watched",
        });
        const retry = phone.getByRole("button", { name: "Retry", exact: true });
        const undo = phone.getByRole("button", { name: "Undo", exact: true });
        const snapshot = () =>
          db
            .prepare(
              "SELECT * FROM watch_state WHERE episode_id BETWEEN 6821 AND 6823 ORDER BY episode_id",
            )
            .all();
        let posts = 0;
        await phone.route("**/_serverFn/**", async (route) => {
          if (route.request().method() === "POST" && ++posts === 1) {
            if (delay === "lost response") {
              await route.fetch();
              await hold;
              await route.abort();
              return;
            }
            await hold;
          }
          await route.continue();
        });
        await episode.tap();
        await phone.getByRole("link", { name: "Library", exact: true }).tap();
        await expect(phone.getByText("Saving Blue Pier…")).toBeVisible();
        if (delay === "lost response") {
          release();
          await expect(retry).toBeEnabled();
        }
        await desktop.goto("/show/682");
        const mark = (state: string) =>
          desktop.getByRole("button", { name: "Mark S01E02 " + state, exact: true });
        if (delay === "outgoing") await mark("watched").click();
        await mark("unwatched").click();
        await expect(mark("watched")).toBeEnabled();
        const newer = snapshot();
        expect(newer).toMatchObject([
          { episode_id: 6821, source: "import" },
          { episode_id: 6822, watched: 0, source: "manual" },
        ]);
        if (delay === "lost response") await retry.tap();
        else release();
        await expect(phone.getByText("Saving Blue Pier…")).toHaveCount(0);
        expect(snapshot()).toEqual(newer);
        await expect(
          phone.getByRole("status").filter({ hasText: "Blue Pier changed" }),
        ).toBeVisible();
        await expect(undo).toHaveCount(0);
        await expect(retry).toHaveCount(0);
        await phone.goBack();
        await expect(episode).toBeEnabled();
        await episode.tap();
        await undo.tap();
        await expect(episode).toBeEnabled();
        expect(snapshot()).toEqual(newer);
        expect(posts).toBe(delay === "lost response" ? 4 : 3);
      } finally {
        release();
        await mobile.close();
        db.prepare("DELETE FROM show WHERE tmdb_id=682").run();
        db.close();
      }
    },
  );
}
