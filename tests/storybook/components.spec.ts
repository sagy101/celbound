import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { z } from "zod";

const index = z
  .object({ entries: z.record(z.string(), z.object({ id: z.string(), type: z.string() })) })
  .parse(JSON.parse(readFileSync("storybook-static/index.json", "utf8")));
const stories = Object.values(index.entries).filter((entry) => entry.type === "story");
test("the catalog includes every shipped primitive and tracking pattern", () => {
  expect(stories.map((s) => s.id)).toEqual(
    expect.arrayContaining([
      "primitives-controls--button-states",
      "primitives-controls--icons",
      "tracking-continue-watching--ready",
      "tracking-continue-watching--saving",
      "tracking-continue-watching--empty",
      "tracking-continue-watching--single-long-title",
      "tracking-upcoming-row--dated",
      "tracking-upcoming-row--empty",
      "tracking-upcoming-row--unknown-date",
      "tracking-upcoming-row--long-title",
      "feedback-undo--available",
      "feedback-undo--long-message",
      "navigation-shell--up-next",
      "navigation-shell--library",
      "navigation-shell--discover",
      "navigation-shell--calendar",
    ]),
  );
});
for (const { id } of stories) {
  test(id, async ({ page }) => {
    await page.goto("/iframe.html?id=" + id + "&viewMode=story");
    await expect(page.locator("body")).toHaveClass(/sb-show-main/);
    const root = page.locator("#storybook-root");
    if (id === "tracking-continue-watching--empty") {
      await expect(root.getByTestId("empty-queue")).toHaveJSProperty("innerHTML", "");
      return;
    }
    await expect(root.locator(":scope > *").first()).toBeVisible();
    if (id === "tracking-upcoming-row--empty") {
      const row = root.getByRole("article");
      await expect(row.getByRole("heading", { name: "Night train" })).toBeVisible();
      await expect(row.locator(".missing-art")).toBeVisible();
      await expect(row.locator(".missing-art")).toHaveText("Night train");
      await expect(row.getByText("Fri 12 Jun")).toBeVisible();
    }
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const a11y = await new AxeBuilder({ page }).include("#storybook-root").analyze();
    expect(
      a11y.violations.filter((v) => v.impact === "serious" || v.impact === "critical"),
    ).toEqual([]);
    await expect(page).toHaveScreenshot(id + ".png");
  });
}
test("compact carousel and its reduced-motion watch control", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 680 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/iframe.html?id=tracking-continue-watching--ready&viewMode=story");
  const next = page.getByRole("button", { name: "Next show" });
  await next.click();
  await expect(page.getByText("2 / 4", { exact: true })).toBeVisible();
  const tick = page.getByRole("button", { name: /Mark After the rain/ });
  await tick.focus();
  await expect(tick).toHaveCSS("transition-duration", "0s");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect(page).toHaveScreenshot("compact-reduced-motion.png");
});
