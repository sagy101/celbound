import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { unlockHome } from "./app-fixture";

test.use({ viewport: { width: 360, height: 800 } });

test.beforeEach(async ({ page, context, baseURL }) => {
  if (!baseURL) throw Error("Requires isolated browser test");
  const origin = new URL(baseURL).origin;
  await context.route(
    (url) => /^https?:$/.test(url.protocol) && url.origin !== origin,
    async (route) => {
      await route.abort();
      expect.soft(false, "Unexpected external request from Settings").toBe(true);
    },
  );
  await unlockHome(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("button", { name: "Prepare feedback" })).toBeVisible();
});

test("a custom build offers manual comparison and inactive research stays private", async ({
  page,
}) => {
  const updates = page.getByRole("region", { name: "Updates" });
  await expect(page.getByText("Loaded version e2e-runtime.17")).toBeVisible();
  await expect(updates.getByRole("link", { name: "Compare releases" })).toHaveAttribute(
    "href",
    "https://github.com/sagy101/celbound/releases",
  );
  await expect(updates.getByRole("button", { name: "Check now" })).toHaveCount(0);
  await expect(updates.getByRole("checkbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Preview research summary" }).click();
  const summary = page.getByRole("dialog", { name: "Research summary" });
  await expect(summary.getByRole("status")).toContainText("Research is off or has expired");
  await expect(summary.getByRole("button", { name: "Download summary" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(summary).toHaveCount(0);
  await expect(updates).toBeVisible();
});

test("feedback stays local, cancellation discards it and download matches the exact review", async ({
  page,
}) => {
  const open = page.getByRole("button", { name: "Prepare feedback" });
  const feedback = page.getByRole("dialog", { name: "Feedback", exact: true });
  const expected = feedback.getByLabel("Expected result");
  const actual = feedback.getByLabel("Actual result");
  const preview = feedback.getByRole("button", { name: "Preview feedback" });
  const downloads: string[] = [];
  page.on("download", (file) => downloads.push(file.suggestedFilename()));
  const marker = "DraftOnlyCanary";
  page.on("request", (request) => {
    if (request.url().includes(marker) || request.postData()?.includes(marker))
      expect.soft(false, "Draft leaked into a request").toBe(true);
  });

  await expect(page.getByRole("heading", { name: "Local reports" })).toBeVisible();
  await open.click();
  await expected.fill(marker);
  await actual.fill("passphrase=fictional");
  await expect(feedback.getByRole("alert")).toContainText("Remove possible credentials");
  await expect(preview).toBeDisabled();
  await actual.fill("Cancelled");
  await preview.click();
  await expect(feedback.getByRole("button", { name: "Download feedback" })).toBeVisible();
  await expect(feedback.getByRole("button", { name: "Review private send" })).toHaveCount(0);
  await feedback.getByRole("button", { name: "Cancel" }).click();
  await expect(feedback).toHaveCount(0);
  expect(downloads).toEqual([]);

  await open.click();
  await expect(expected).toHaveValue("");
  await expect(actual).toHaveValue("");
  await feedback.getByLabel("Issue type").selectOption("progress");
  await expect(feedback.getByRole("status")).toContainText("No matching incident");
  await expect(feedback.getByRole("checkbox")).toHaveCount(0);
  const message = { issue: "progress", expected: "Undo", actual: "No change", comment: marker };
  await expected.fill(message.expected);
  await actual.fill(message.actual);
  await feedback.getByLabel("Comment (optional)").fill(message.comment);
  await expect(feedback.getByRole("link", { name: /public GitHub issue/ })).toHaveAttribute(
    "href",
    "https://github.com/sagy101/celbound/issues/new",
  );
  await preview.click();
  await expect(feedback.getByText("No diagnostics included.")).toBeVisible();
  await feedback.getByText("Show exact data").click();
  const reviewed = await feedback.locator("code").innerText();
  expect(JSON.parse(reviewed)).toEqual({ version: 1, message });
  expect(downloads).toEqual([]);
  const download = page.waitForEvent("download");
  await feedback.getByRole("button", { name: "Download feedback" }).click();
  const file = await download;
  expect(await readFile(await file.path(), "utf8")).toBe(reviewed);
  await expect(feedback).toHaveCount(0);
  expect(downloads).toEqual(["celbound-feedback.json"]);
  await expect(open).toBeVisible();
});
