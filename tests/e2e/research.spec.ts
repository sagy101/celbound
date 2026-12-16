import { expect, test, type Page } from "@playwright/test";
import { deferred } from "../../src/tests/deferred";
import { testDatabase, unlockHome } from "./app-fixture";

async function research(page: Page) {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Recommendation research", exact: true }).click();
  const panel = page.getByRole("region", { name: "Recommendation research", exact: true });
  await expect(panel).toBeVisible();
  return panel;
}

test("stopping research on another device keeps a pending Watch private and deletion keeps progress", async ({
  page,
  browser,
  baseURL,
}) => {
  if (!baseURL) throw Error("Requires isolated browser test database");
  await using other = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const reader = await other.newPage();
  const db = testDatabase();
  db.pragma("foreign_keys=ON");
  const saved = () =>
    db
      .prepare(
        "SELECT episode_id FROM watch_state WHERE episode_id BETWEEN 89101 AND 89104 AND watched=1 ORDER BY episode_id",
      )
      .pluck()
      .all();
  const observed = () =>
    db
      .prepare<[], { episode: number; consent: string }>(
        `SELECT json_extract(value, '$.payload.changes[0].episodeId') AS episode,
        json_extract(value, '$.interval') AS consent
        FROM kv WHERE key GLOB 'research/event/*' AND json_extract(value, '$.payload.kind')='tracking'
        ORDER BY rowid`,
      )
      .all();
  const mark = (n: number) =>
    reader.getByRole("button", {
      name: `Mark Wind Courier season 1 episode ${String(n)} watched`,
      exact: true,
    });
  const release = deferred<undefined>();
  try {
    db.exec(`INSERT INTO show VALUES(8910,'Wind Courier','Wind Courier','A fictional flight.',NULL,NULL,'Returning Series','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
      INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES
      (89100,8910,1,1,'Pilot','2019-12-31'),(89101,8910,1,2,'Jetty','2020-01-01'),(89102,8910,1,3,'Ship','2020-01-02'),
      (89103,8910,1,4,'Bay','2020-01-03'),(89104,8910,1,5,'Cloud','2020-01-04');
      INSERT INTO watch_state VALUES(89100,1,'2019-12-31','import')`);
    await unlockHome(reader);
    await mark(2).click();
    await expect.poll(saved).toEqual([89101]);
    expect(observed()).toEqual([]);

    await unlockHome(page);
    await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
    const panel = await research(page);
    const collect = panel.getByRole("switch", { name: "Collect signals" });
    const confirm = (name: string) => page.getByRole("button", { name, exact: true }).click();
    await expect(collect).not.toBeChecked();
    await expect(panel.getByRole("checkbox", { name: "Include archive picks" })).not.toBeChecked();
    await expect(
      panel.getByRole("checkbox", { name: "Include navigation and media" }),
    ).not.toBeChecked();
    await collect.click();
    await confirm("Cancel");
    await expect(collect).not.toBeChecked();
    await collect.click();
    await confirm("Start collecting");
    await expect(collect).toBeChecked();

    await mark(3).click();
    await expect.poll(saved).toEqual([89101, 89102]);
    const first = observed();
    expect(first).toEqual([{ episode: 89102, consent: expect.any(String) }]);

    // Let Stop commit before the already open reader's real mutation reaches the server.
    let pending = false;
    await reader.route("**/_serverFn/**", async (route) => {
      if (route.request().method() === "POST") {
        pending = true;
        await release.promise;
      }
      await route.continue();
    });
    await mark(4).click();
    await expect.poll(() => pending).toBe(true);
    expect(saved()).toEqual([89101, 89102]);
    await collect.click();
    await confirm("Stop collecting");
    await expect(collect).not.toBeChecked();
    release.resolve(undefined);
    await expect.poll(saved).toEqual([89101, 89102, 89103]);
    expect(observed()).toEqual(first);

    await research(page);
    await collect.click();
    await confirm("Start collecting");
    await expect(collect).toBeChecked();
    await mark(5).click();
    const all = [89101, 89102, 89103, 89104];
    await expect.poll(saved).toEqual(all);
    const second = observed();
    expect(second).toEqual([...first, { episode: 89104, consent: expect.any(String) }]);
    expect(new Set(second.map(({ consent }) => consent)).size).toBe(2);

    await research(page);
    await confirm("Delete research data");
    await confirm("Cancel");
    expect(observed()).toEqual(second);
    await confirm("Delete research data");
    await confirm("Confirm deletion");
    await expect.poll(observed).toEqual([]);
    await research(page);
    await expect(collect).not.toBeChecked();
    expect(saved()).toEqual(all);
  } finally {
    release.resolve(undefined);
    await reader.unrouteAll({ behavior: "wait" });
    db.exec("DELETE FROM show WHERE tmdb_id=8910");
    db.close();
  }
});
