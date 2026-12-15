import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator } from "@playwright/test";
import Database from "better-sqlite3";
import { basename, join } from "node:path";
import { editionSnapshot } from "../../src/features/discover/revision";

function fixtures(airDate = "2020-01-01") {
  const dir = process.env.DATA_DIR;
  if (!dir || !basename(dir).startsWith("tracktv-auth-test-"))
    throw Error("Requires isolated browser test database");
  const db = new Database(join(dir, "tracktv.sqlite"), { fileMustExist: true });
  db.pragma("foreign_keys = ON");
  for (const [id, title] of [
    [1501, "Moonlight"],
    [1502, "Snowfall"],
  ] as const) {
    db.prepare(
      `INSERT INTO show VALUES(?,?,?,'A journey.',NULL,NULL,'Returning Series','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01')`,
    ).run(id, title, title);
    for (const n of [1, 2])
      db.prepare(
        "INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES (?,?,1,?,?,?)",
      ).run(id * 10 + n, id, n, title + " " + String(n), airDate);
    db.prepare("INSERT INTO watch_state VALUES(?,1,'2020-01-01','import')").run(id * 10 + 1);
  }
  return () => {
    db.exec("DELETE FROM show WHERE tmdb_id IN (1501,1502)");
    db.close();
  };
}

const edition = {
  catalogConfigured: true,
  season: "Fall 2026",
  nextSeason: "Winter 2027",
  sequels: [],
  upcoming: [],
  picks: [
    {
      id: 5,
      tmdbId: 50,
      title: "Starfall",
      poster: null,
      banner: null,
      trailer: null,
      services: [],
      genres: [],
      premiere: null,
      score: null,
      why: "",
      wildcard: false,
      inLibrary: false,
    },
  ],
};

async function exposed(locator: Locator) {
  await expect(locator).toBeVisible();
  expect(
    await locator.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return el.contains(
        document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
      );
    }),
  ).toBe(true);
}

for (const width of [320, 360, 390, 1440]) {
  test(
    "watch actions, Discover and navigation feedback remain reachable at " + String(width),
    async ({ page }) => {
      const pass = process.env.E2E_OWNER_PASSPHRASE;
      if (!pass) throw Error("Requires isolated browser test");
      const cleanup = fixtures();
      try {
        await page.setViewportSize({ width, height: 844 });
        await page.goto("/");
        await page.getByLabel("Passphrase").fill(pass);
        await page.getByRole("button", { name: "Unlock" }).click();
        await expect(page.locator(".key-guide:enabled")).toBeAttached();
        await page.route("**/_serverFn/**", (route) => route.abort(), { times: 1 });
        await page
          .getByRole("button", { name: /Mark Moonlight season 1 episode 2 watched/ })
          .click();
        const retry = page.getByRole("button", { name: "Retry", exact: true });
        await expect(retry).toBeVisible();
        await page
          .getByRole("button", { name: /Mark Snowfall season 1 episode 2 watched/ })
          .click();
        const undo = page.getByRole("button", { name: "Undo", exact: true });
        await expect(undo).toBeVisible();
        // Hold subsequent Add and Calendar requests without contacting any catalog provider.
        await page.route("**/_serverFn/**", () => {
          // Playwright holds the requests until this isolated page closes.
        });
        await page.route(
          "**/_serverFn/**",
          (route) => route.fulfill({ json: { result: edition } }),
          { times: 1 },
        );
        await page.route(
          "**/_serverFn/**",
          (route) =>
            route.fulfill({ json: { result: { revision: "local-edition", spotlight: null } } }),
          { times: 1 },
        );
        await page.getByRole("link", { name: "Discover", exact: true }).click();
        await page.getByRole("button", { name: "Add Starfall" }).click({ timeout: 2500 });
        const adding = page.getByText("Adding Starfall…", { exact: true });
        await exposed(adding);
        await page.getByRole("link", { name: "Calendar", exact: true }).click();
        const opening = page.getByText("Opening Calendar…");
        await expect(opening).toBeVisible();
        const nav = await opening.boundingBox();
        const change = await undo.boundingBox();
        if (!nav || !change) throw Error("Missing feedback");
        expect(nav.y + nav.height).toBeLessThan(change.y);
        await exposed(adding);
        await exposed(retry);
        await exposed(undo);
        const headingRight = await page
          .getByRole("heading", { name: "Discover", exact: true })
          .evaluate((heading) => {
            const text = document.createRange();
            text.selectNodeContents(heading);
            return text.getBoundingClientRect().right;
          });
        expect.soft(nav.x).toBeGreaterThan(headingRight);
        for (const action of [retry, page.getByRole("button", { name: "Dismiss", exact: true })]) {
          const lines = await action.evaluate((button) => {
            const text = document.createRange();
            text.selectNodeContents(button);
            return text.getClientRects().length;
          });
          expect.soft(lines).toBe(1);
        }
      } finally {
        cleanup();
      }
    },
  );
}

test("visible actions across the issue can be called by their printed names", async ({ page }) => {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  const cleanup = fixtures(new Date().toISOString().slice(0, 10));
  const check = async () => {
    const underlined = await page
      .locator("a, button, summary, :is(a, button, summary) *")
      .evaluateAll((nodes) =>
        nodes
          .filter(
            (node) =>
              node.getBoundingClientRect().width &&
              getComputedStyle(node).textDecorationLine.includes("underline"),
          )
          .map((node) => node.tagName + " " + (node.getAttribute("class") ?? "")),
      );
    expect.soft(underlined).toEqual([]);
    const result = await new AxeBuilder({ page })
      .withRules(["label-content-name-mismatch", "button-name"])
      .analyze();
    expect.soft(result.violations.flatMap((v) => v.nodes.map((n) => n.target))).toEqual([]);
  };
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await check();
    await page.getByLabel("Passphrase").fill(pass);
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.locator(".key-guide:enabled")).toBeAttached();
    await check();
    await page.getByRole("link", { name: "Library", exact: true }).click();
    await expect(page.locator(".library-grid")).toBeVisible();
    await check();
    await page.getByRole("button", { name: "Spines" }).click();
    await expect(page.locator(".library-grid [data-watch]").first()).toBeVisible();
    await check();
    await page.locator('.library-grid a[href="/show/1501"]').click();
    await expect(page.getByRole("heading", { name: "Episode guide" })).toBeVisible();
    await check();
    await page.getByRole("link", { name: "Search", exact: true }).click();
    await expect(page.getByRole("searchbox")).toBeVisible();
    await check();
    await page.getByRole("link", { name: "Calendar", exact: true }).click();
    await expect(page.getByRole("group", { name: "Air dates" }).getByRole("button")).toBeVisible();
    await check();
    const data = {
      ...edition,
      picks: edition.picks.map((p) => ({ ...p, poster: "/issue-cat.webp", wildcard: true })),
    };
    await page.route("**/_serverFn/**", (route) => route.fulfill({ json: { result: [] } }), {
      times: 1,
    });
    await page.route("**/_serverFn/**", (route) => route.fulfill({ json: { result: data } }), {
      times: 1,
    });
    await page.route(
      "**/_serverFn/**",
      (route) => route.fulfill({ json: { result: { revision: "labels", spotlight: null } } }),
      {
        times: 1,
      },
    );
    await page.getByRole("link", { name: "Discover", exact: true }).click();
    await expect(page.locator(".paper-band")).toBeVisible();
    await expect(page.locator(".pick-insert summary")).toBeVisible();
    await check();
  } finally {
    cleanup();
  }
});

test("story turns skip revision reads but returning from Library checks for changes", async ({
  page,
}) => {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.locator(".key-guide:enabled")).toBeAttached();
  const data = {
    ...edition,
    picks: [
      ...edition.picks,
      ...edition.picks.map((p) => ({ ...p, id: 6, tmdbId: 60, title: "Starlight" })),
    ],
  };
  let revision = "";
  let reads = 0;
  await page.route("**/_serverFn/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === revision) {
      reads++;
      return route.fulfill({ json: { result: { revision: "original", spotlight: null } } });
    }
    return route.continue();
  });
  await page.route("**/_serverFn/**", (route) => route.fulfill({ json: { result: [] } }), {
    times: 1,
  });
  await page.route("**/_serverFn/**", (route) => route.fulfill({ json: { result: data } }), {
    times: 1,
  });
  await page.route(
    "**/_serverFn/**",
    (route) => {
      revision = new URL(route.request().url()).pathname;
      reads++;
      return route.fulfill({ json: { result: { revision: "original", spotlight: null } } });
    },
    { times: 1 },
  );
  const tab = page.getByRole("link", { name: "Discover", exact: true });
  await tab.click();
  await page.getByRole("link", { name: "Starfall", exact: true }).click();
  await page.getByRole("button", { name: "Next story" }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Starlight" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Where to watch Starlight" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(2);
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Starfall", exact: true })).toBeFocused();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
  expect.soft(reads).toBe(1);
  await tab.click();
  await expect(page.getByRole("link", { name: "Starfall", exact: true })).toBeVisible();
  expect(reads).toBe(2);
});

test.describe("reference phone", () => {
  test.use({
    viewport: { width: 360, height: 800 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });

  for (const [percent, title] of [
    [100, "Starfall"],
    [200, "Starfall"],
    [200, "Starfall Express Days"],
  ] as const) {
    test(
      "rotates " + title + " without losing the return target at " + String(percent) + "%",
      async ({ page }) => {
        const pass = process.env.E2E_OWNER_PASSPHRASE;
        if (!pass) throw Error("Requires isolated browser test");
        await page.goto("/");
        await page.getByLabel("Passphrase").fill(pass);
        await page.getByRole("button", { name: "Unlock" }).tap();
        await expect(page.locator(".key-guide:enabled")).toBeAttached();
        await page.evaluate((size) => {
          document.documentElement.style.fontSize = String(size) + "%";
        }, percent);
        const details = {
          title,
          original: title,
          status: "Returning Series",
          genres: ["Adventure"],
          overview: "A star falls on a quiet town.",
          seasons: 1,
          episodes: 12,
          inLibrary: false,
        };
        const issue = { ...edition, picks: edition.picks.map((pick) => ({ ...pick, title })) };
        const responses = [{ revision: "phone", spotlight: null }, issue, [], details];
        await page.route("**/_serverFn/**", (route) => {
          const result = responses.shift();
          return result ? route.fulfill({ json: { result } }) : route.abort();
        });
        const discover = page.getByRole("link", { name: "Discover", exact: true });
        await exposed(discover);
        await discover.tap();
        const opener = page.getByRole("link", { name: title, exact: true });
        await expect(opener).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await opener.evaluate((el) => {
          el.scrollIntoView({ block: "center", behavior: "instant" });
        });
        if (title !== "Starfall") {
          await opener.evaluate((el) => {
            window.scrollBy(0, el.getBoundingClientRect().top - 60);
          });
        }
        await exposed(opener);
        await opener.tap();
        const story = page.getByRole("dialog");
        await expect(story.getByRole("heading", { name: "Series guide" })).toBeVisible();
        const close = story.getByRole("button", { name: "Close", exact: true });
        await expect(close).toBeFocused();
        await exposed(close);

        const rotate = async (width: number, height: number) => {
          await page.setViewportSize({ width, height });
          await expect
            .poll(() => page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]))
            .toEqual([width, height, 3]);
        };
        const checkReturn = async () => {
          await expect(opener).toBeFocused();
          // With large text the second line can still take taps when the title is cut off.
          await expect(opener).toBeInViewport({ ratio: 1 });
          await exposed(opener);
          await expect
            .poll(() =>
              opener.evaluate((el) => {
                const dock = document.querySelector(".mast");
                return (
                  !!dock && el.getBoundingClientRect().bottom <= dock.getBoundingClientRect().top
                );
              }),
            )
            .toBe(true);
          await exposed(discover);
        };
        await rotate(800, 360);
        await expect(close).toBeFocused();
        await exposed(close);
        const plan = story.getByRole("button", { name: "Plan series" });
        await plan.evaluate((el) => {
          el.scrollIntoView({ block: "center", behavior: "instant" });
        });
        await exposed(plan);
        await exposed(close);
        await close.tap();
        await expect(story).toHaveCount(0);
        await checkReturn();
        await rotate(360, 800);
        await checkReturn();
      },
    );
  }
});

test("an open Discover issue reconciles library changes without ranking again", async ({
  page,
}) => {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  await page.clock.install({ time: new Date("2028-12-30T23:58:00Z") });
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.locator(".key-guide:enabled")).toBeAttached();
  let loader = "";
  let rankings = 0;
  let seasonal = "";
  await page.route("**/_serverFn/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    loader ||= path;
    // Simulate an enabled issue while reading real eligibility from the isolated library.
    if (loader === path)
      return route.fulfill({ json: { result: { ...editionSnapshot(), spotlight: null } } });
    seasonal ||= path;
    if (seasonal !== path) return route.fulfill({ json: { result: [] } });
    rankings++;
    return route.fulfill({
      json: {
        result: {
          ...edition,
          catalogConfigured: false,
          picks: [
            { ...edition.picks[0], tmdbId: 1501, title: "Moonlight" },
            { ...edition.picks[0], id: 6 },
          ],
        },
      },
    });
  });
  await page.getByRole("link", { name: "Discover", exact: true }).first().click();
  const add = page.getByRole("button", { name: "Add Moonlight" });
  await expect(add).toBeVisible();
  const cleanup = fixtures();
  try {
    await page.clock.fastForward(121000);
    await expect(add).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Not interested in Moonlight" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add Starfall" })).toBeVisible();
    expect(rankings).toBe(1);
  } finally {
    cleanup();
  }
});

test("browses the archive independently and returns to the same past release", async ({ page }) => {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.locator(".key-guide:enabled")).toBeAttached();
  const archiveIssue = "2026-12-14/" + "a".repeat(64);
  const reports: string[] = [];
  const older = Array.from({ length: 7 }, (_, i) => ({
    ...edition.picks[0],
    id: 80 + i,
    tmdbId: 800 + i,
    archiveIssue,
    title: "Earlier " + String(i + 1),
    premiere: "7 Apr 1994",
  }));
  const revision = { revision: "archive", spotlight: null };
  const responses = [revision, edition, older];
  const paths: string[] = [];
  await page.route("**/_serverFn/**", (route) => {
    if (route.request().method() === "POST") {
      reports.push(route.request().postData() ?? "");
      return route.fulfill({ json: { result: null } });
    }
    const path = new URL(route.request().url()).pathname;
    paths.push(path);
    const result = path === paths[0] && paths.length > 1 ? revision : responses.shift();
    return result ? route.fulfill({ json: { result } }) : route.abort();
  });
  await page.getByRole("link", { name: "Discover", exact: true }).click();
  const archive = page.getByRole("region", { name: "From the archives" });
  await expect(archive.getByRole("article")).toHaveCount(6, { timeout: 2000 });
  await expect(page.getByRole("link", { name: "Starfall", exact: true })).toBeVisible();
  expect(new Set(paths).size).toBe(3);
  await archive.getByRole("button", { name: "Show more archive picks" }).click();
  const title = archive.getByRole("link", { name: "Earlier 7", exact: true });
  await expect(title).toBeFocused();
  await title.click();
  await expect(page.getByRole("dialog", { name: "Earlier 7" })).toBeVisible();
  await expect
    .poll(() => reports.some((body) => body.includes(archiveIssue) && body.includes("action")))
    .toBe(true);
  await page.goBack();
  await expect(title).toBeFocused();
  await expect(archive.getByRole("article")).toHaveCount(7);
  const top = () => title.evaluate((element) => element.getBoundingClientRect().top);
  const before = await top();
  async function openLibrary() {
    await page.route("**/_serverFn/**", (route) => route.fulfill({ json: { result: [] } }), {
      times: 1,
    });
    await page.getByRole("link", { name: "Library", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
  }
  await openLibrary();
  await page.goBack();
  await expect(archive.getByRole("article")).toHaveCount(7, { timeout: 1500 });
  await expect
    .poll(async () => Math.abs((await top()) - before), { timeout: 1500 })
    .toBeLessThan(2);
  await exposed(title);
  await openLibrary();
  await page.getByRole("link", { name: "Discover", exact: true }).click();
  await expect(archive.getByRole("article")).toHaveCount(6);
  expect(paths.filter((path) => path === paths[1])).toHaveLength(1);
  expect(paths.filter((path) => path === paths[2])).toHaveLength(1);
});
