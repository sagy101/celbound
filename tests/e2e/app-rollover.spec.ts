import { expect, test } from "@playwright/test";
import { collection } from "./library-fixture";

test.beforeEach(async ({ page }) => {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test database");
  // A Sunday at year end changes all three labels at once.
  await page.clock.install({ time: new Date("2028-12-30T23:58:00Z") });
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.locator(".key-guide:enabled").waitFor({ state: "attached" });
});

test("the open calendar turns the issue at UTC midnight and respects a chosen period", async ({
  page,
}) => {
  await page.getByRole("link", { name: "Calendar", exact: true }).first().click();
  const selected = page.locator(".calendar-pager time");
  const heading = page.locator(".calendar-title");
  const issue = page.locator(".issue-line");
  await expect(selected).toHaveAttribute("datetime", "2028-12-30");
  await page.clock.fastForward(121000);
  await expect(issue).toHaveText("Issue 52 · Sun 31 Dec");
  await expect(selected).toHaveAttribute("datetime", "2028-12-31");
  await expect(heading).toContainText("2028");

  await page.clock.fastForward("24:00:00");
  await expect(issue).toHaveText("Issue 01 · Mon 1 Jan");
  await expect(selected).toHaveAttribute("datetime", "2029-01-01");
  await expect(selected).toHaveText("Today");
  await expect(heading).toContainText("2029");

  await page.getByRole("button", { name: "Next week" }).click();
  await expect(selected).toHaveAttribute("datetime", "2029-01-08");
  await page.clock.fastForward("24:00:00");
  await expect(issue).toHaveText("Issue 01 · Tue 2 Jan");
  await expect(selected).toHaveAttribute("datetime", "2029-01-08");
  await page.getByRole("button", { name: "Back to today" }).click();
  await expect(selected).toHaveAttribute("datetime", "2029-01-02");
  await expect(heading).toBeFocused();
});

test("refreshes the Discover spotlight at midnight and ranks only on entry or Retry", async ({
  page,
}) => {
  let revision = "Saturday";
  let tracked: number[] = [];
  const revisions: string[] = [];
  let revisionPath = "";
  let discoverPath = "";
  const requests: string[] = [];
  let release!: () => void;
  const pending = new Promise<void>((done) => {
    release = done;
  });
  await page.route("**/_serverFn/**", async (route) => {
    // The authenticated entry reads the revision first and then requests the edition.
    const path = new URL(route.request().url()).pathname;
    revisionPath ||= path;
    if (path === revisionPath) {
      revisions.push(revision);
      return route.fulfill({
        json: {
          result: {
            revision,
            eligibility: { tracked, dropped: [], dismissed: [] },
            spotlight: { title: revision + " train", season: 1, episode: 5, date: "2029-01-02" },
          },
        },
      });
    }
    discoverPath ||= path;
    if (path !== discoverPath) return route.fulfill({ json: { result: [] } });
    requests.push(revision);
    if (requests.length === 1) {
      await pending;
      return route.abort();
    }
    return route.fulfill({
      json: {
        result: {
          season: revision + " picks",
          nextSeason: "Spring",
          picks: [],
          sequels: [],
          upcoming: [],
          issue: null,
          catalogConfigured: false,
        },
      },
    });
  });
  await page.getByRole("link", { name: "Discover", exact: true }).first().click();
  try {
    await expect(page.getByText("Saturday train")).toBeVisible();
    await expect.poll(() => requests.length).toBe(1);
    revision = "Sunday";
    await page.clock.fastForward(121000);
    await expect(page.getByText("Sunday train")).toBeVisible();
  } finally {
    release();
  }
  const retry = page.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  expect(requests).toEqual(["Saturday"]);
  await retry.click();
  await expect(page.getByText("Sunday picks")).toBeVisible();

  const calendar = page.getByRole("link", { name: "Calendar", exact: true }).first();
  await calendar.click();
  await expect(page.locator(".calendar-pager time")).toHaveAttribute("datetime", "2028-12-31");
  await page.goBack();
  await expect(page.getByText("Sunday picks")).toBeVisible();
  expect(requests).toEqual(["Saturday", "Sunday"]);

  await calendar.click();
  await expect(page.locator(".calendar-pager time")).toBeVisible();
  revision = "New profile";
  await page.goBack();
  await expect(page.getByText("New profile picks")).toBeVisible();

  revision = "Return";
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => revisions.at(-1)).toBe("Return");
  await expect(page.getByText("New profile picks")).toBeVisible();
  await expect(page.getByText("Issue updated")).toHaveCount(0);
  tracked = [909];
  revision = "Other title added";
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.getByText("Library updated")).toBeVisible();
  await expect(page.getByText("New profile picks")).toBeVisible();
  revision = "Monday";
  await page.clock.fastForward("24:00:00");
  await expect(page.locator(".issue-line")).toHaveText("Issue 01 · Mon 1 Jan");
  await calendar.click();
  await expect(page.locator(".calendar-pager time")).toHaveAttribute("datetime", "2029-01-01");
  expect(requests).toEqual(["Saturday", "Sunday", "New profile"]);
});

test("midnight does not retry a failed Discover entry or start ranking", async ({ page }) => {
  let reads = 0;
  await page.route("**/_serverFn/**", async (route) => {
    reads++;
    if (reads <= 2) return route.abort("internetdisconnected");
    const result =
      reads === 3
        ? { revision: "new-day", spotlight: null }
        : reads === 4
          ? {
              season: "Winter",
              nextSeason: "Spring",
              sequels: [],
              picks: [],
              upcoming: [],
              catalogConfigured: false,
            }
          : [];
    return route.fulfill({ json: { result } });
  });
  await page.getByRole("link", { name: "Discover", exact: true }).click();
  const retry = page.getByRole("button", { name: "Retry chapter" });
  await expect(retry).toBeEnabled({ timeout: 2000 });
  await retry.press("Enter");
  await expect.poll(() => reads).toBe(2);
  await expect(retry).toBeEnabled();
  await expect.soft(retry).toBeFocused({ timeout: 1000 });
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(121000);
  await expect(page.locator(".issue-line")).toHaveText("Issue 52 · Sun 31 Dec");
  await page.clock.fastForward("24:00:00");
  await expect(page.locator(".issue-line")).toHaveText("Issue 01 · Mon 1 Jan");
  await expect(retry).toBeFocused();
  await page.getByRole("link", { name: "Search", exact: true }).focus();
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(retry).toBeEnabled({ timeout: 1000 });
  expect(reads).toBe(2);
  await retry.click();
  await expect(page.getByText("No earlier matches found.")).toBeVisible();
  expect(reads).toBe(5);
});

test("returning to Search leaves an unfinished query alone", async ({ page }) => {
  await page.getByRole("link", { name: "Search", exact: true }).click();
  const query = page.getByRole("searchbox");
  await query.fill("S");
  const reads: string[] = [];
  await page.route("**/_serverFn/**", async (route) => {
    reads.push(route.request().url());
    await route.abort("internetdisconnected");
  });
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(500);
  await page.keyboard.press("ArrowLeft");
  await expect(query).toHaveValue("S");
  await expect(query).toBeFocused();
  await page.clock.fastForward(121000);
  await expect(page.locator(".issue-line")).toHaveText("Issue 52 · Sun 31 Dec");
  await expect(query).toHaveValue("S");
  await expect(query).toBeFocused();
  expect(reads).toEqual([]);
  await page.unroute("**/_serverFn/**");
  await page.getByRole("link", { name: "Calendar", exact: true }).first().click();
  await expect(page.locator(".calendar-pager time")).toHaveAttribute("datetime", "2028-12-31");
  await expect(page.locator(".issue-line")).toHaveText("Issue 52 · Sun 31 Dec", { timeout: 1000 });
  await page.goBack();
  await expect(query).toHaveValue("S");
  await expect(page.locator(".issue-line")).toHaveText("Issue 52 · Sun 31 Dec");
});

test("explicitly reopening Search rechecks local titles after another device removes a show", async ({
  page,
}) => {
  const db = collection();
  try {
    db.exec(
      "INSERT INTO show VALUES(73000,'Sea Lantern','Sea Lantern','A harbor.',NULL,NULL,'Returning Series','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01')",
    );
    await page.getByRole("link", { name: "Search", exact: true }).click();
    const input = page.getByRole("searchbox");
    await input.fill("S");
    const title = page.locator('a[href="/show/73000"]');
    await expect(title).toBeVisible();
    db.exec("DELETE FROM show WHERE tmdb_id=73000");
    await page.keyboard.press("Control+k");
    await expect(title).toHaveCount(0, { timeout: 2000 });
    await expect(input).toHaveValue("S");
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=73000");
    db.close();
  }
});

test("offline midnight keeps the chosen week readable until a single reconnect", async ({
  page,
}) => {
  await page.getByRole("link", { name: "Calendar", exact: true }).first().click();
  await page.getByRole("button", { name: "Next week" }).click();
  const selected = page.locator(".calendar-pager time");
  await expect(selected).toHaveAttribute("datetime", "2029-01-06");
  const reads: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/_serverFn/")) reads.push(request.url());
  });
  await page.context().setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(121000);
  await page.clock.fastForward("24:00:00");
  await expect(selected).toHaveAttribute("datetime", "2029-01-06");
  expect(reads).toEqual([]);
  await page.context().setOffline(false);
  await expect(page.locator(".issue-line")).toHaveText("Issue 01 · Mon 1 Jan");
  await expect(selected).toHaveAttribute("datetime", "2029-01-06");
  expect(reads).toHaveLength(2);
});

test("a hidden calendar waits until it is visible to turn Today", async ({ page }) => {
  await page.getByRole("link", { name: "Calendar", exact: true }).first().click();
  const selected = page.locator(".calendar-pager time");
  await expect(selected).toHaveAttribute("datetime", "2028-12-30");
  // Headless Chromium otherwise treats every tab as foregrounded.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(121000);
  await page.clock.fastForward("24:00:00");
  await expect(selected).toHaveAttribute("datetime", "2028-12-30");
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(selected).toHaveAttribute("datetime", "2029-01-01");
  await expect(page.locator(".issue-line")).toHaveText("Issue 01 · Mon 1 Jan");
});
