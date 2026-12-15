import { createServer } from "vite";
import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { Shell } from "./shell";
import { ContinueWatching, UpcomingRow, type ReadyEpisode, type Stock } from "./episodes";

const shows: [string, string, Stock][] = [
  ["Far Horizon and the Quiet Sea", "One Last Morning", "pulp"],
  ["Blue Pier", "Into the Breeze", "pink"],
  ["The Lantern Workshop", "Birds at Dusk", "canary"],
  ["Salt Road", "North by Night", "cyan"],
];
it("renders the signed layout at both sizes with accessible controls and legible navigation", async () => {
  const server = await createServer({
    configFile: false,
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
  });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const base = server.resolvedUrls?.local[0];
    if (!base) throw new Error("Missing test server URL");
    // Keep layout checks independent of private design documents and remote media.
    await page.setContent(await readFile("tests/fixtures/press-stills.html", "utf8"));
    const episodes: ReadyEpisode[] = [];
    for (const [i, [show, title, stock]] of shows.entries()) {
      const image = await page.locator(".still").nth(i).screenshot();
      episodes.push({
        id: show,
        show,
        title,
        stock,
        season: 2,
        episode: [5, 9, 14, 3][i] ?? 1,
        watched: [4, 8, 13, 2][i] ?? 0,
        total: 24,
        ready: 3,
        stillUrl: "data:image/png;base64," + image.toString("base64"),
        airDate: "Fri 11 Dec",
      });
    }
    const body = renderToStaticMarkup(
      <Shell path="/" date="2026-12-13">
        <ContinueWatching episodes={episodes} onWatch={() => undefined} />
        <section className="issue-section">
          <h2>Airing next 7 days</h2>
          {episodes.slice(2).map((e) => (
            <UpcomingRow key={e.id} episode={{ ...e, airDate: "Fri 18 Dec" }} />
          ))}
        </section>
      </Shell>,
    );
    await page.route(base + "issue", (route) =>
      route.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<!doctype html><html lang="en"><head><title>Up Next</title><link rel="stylesheet" href="/src/ui/tokens.css?direct"></head><body>${body}</body></html>`,
      }),
    );
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 940 });
      await page.goto(base + "issue");
      await page.evaluate(() => document.fonts.ready);
      expect(
        await page.evaluate(() =>
          [...document.fonts].filter((face) => face.status === "loaded").map((face) => face.family),
        ),
      ).toContain("Dela Gothic One");
      expect(await page.locator("nav a:visible").count()).toBe(4);
      const rail = await page.getByRole("navigation").boundingBox();
      if (!rail) throw new Error("Missing navigation");
      if (width === 390) {
        expect(rail.y).toBeGreaterThan(700);
        expect(rail.width).toBe(width);
      } else {
        expect(rail.x + rail.width).toBeLessThan(250);
        expect(rail.y).toBeLessThan(300);
      }

      const heading = await page.locator(".stock-card h3").first().boundingBox();
      expect(heading?.width).toBeGreaterThan(120);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const audit = await new AxeBuilder({ page }).analyze();
      expect(
        audit.violations
          .filter((v) => v.impact === "serious" || v.impact === "critical")
          .map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })),
      ).toEqual([]);
      const folder = process.env.PRESS_SCREENSHOT_DIR;
      if (folder) await page.screenshot({ path: join(folder, `up-next-${String(width)}.png`) });
      const longTitle = page.locator(".episode-name p").first();
      await longTitle.evaluate((el) => {
        el.textContent = "The Last Light Beyond the Mountains and the Road That Brought Us Here";
      });
      await page
        .locator(".episode-facts strong")
        .first()
        .evaluate((el) => {
          el.textContent = "12 ready";
        });
      const body = await page.locator(".card-body").first().boundingBox();
      const title = await longTitle.boundingBox();
      if (!body || !title) throw new Error("Missing card text");
      expect(title.x + title.width).toBeLessThanOrEqual(body.x + body.width);
      expect(title.y + title.height).toBeLessThan(body.y + body.height);
    }
  } finally {
    await browser.close();
    await server.close();
  }
}, 30000);
