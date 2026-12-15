import { expect, test } from "@playwright/test";

test("the owner unlocks the app and anonymous requests stay outside", async ({ page, request }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel("Passphrase")).toBeVisible();
  expect((await request.get("/health")).ok()).toBe(true);
  expect((await request.get("/_serverFn/test", { maxRedirects: 0 })).status()).toBe(401);
  expect(
    (
      await request.post("/login", {
        form: { passphrase: "invalid" },
        headers: { Origin: "https://elsewhere.test" },
      })
    ).status(),
  ).toBe(403);
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw new Error("Missing ephemeral browser-test passphrase");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByLabel("Passphrase")).toHaveCount(0);
  const home = await page.reload();
  expect(home?.headers()["cache-control"]).toContain("no-store");
  const [session] = await page.context().cookies();
  expect(session).toMatchObject({
    name: "__Host-tracktv",
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
  });
});

test("five incorrect passphrases get a retry and the sixth request is rate-limited", async ({
  page,
}) => {
  await page.goto("/login");
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator("main")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("login-desktop.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath("login-mobile.png") });
  for (let attempt = 1; attempt <= 6; attempt++) {
    await page.getByLabel("Passphrase").fill("incorrect");
    const response = page.waitForResponse((r) => r.request().method() === "POST");
    await page.getByRole("button", { name: "Unlock" }).click();
    expect((await response).status()).toBe(attempt === 6 ? 429 : 401);
    if (attempt < 6) await expect(page.getByLabel("Passphrase")).toBeFocused({ timeout: 800 });
    await expect(page.getByRole("alert")).toContainText(
      attempt === 6 ? "Try again" : "Incorrect passphrase",
    );
  }
});

test("Unlock announces a pending request and guards repeat submission", async ({ page }) => {
  await page.goto("/login");
  let releaseResponse: () => void = () => {
    throw new Error("Missing response gate");
  };
  const release = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  let posts = 0;
  await page.route("**/login", async (route) => {
    posts++;
    await release;
    await route.fulfill({ status: 200, contentType: "text/html", body: "<p>Reply</p>" });
  });
  try {
    await page.getByLabel("Passphrase").fill("temporary browser test");
    // Capture the outgoing document before Playwright waits for its pending navigation.
    const state = await page.evaluate(() => {
      const form = document.querySelector("form");
      if (!form) throw new Error("Missing login form");
      const button = form.querySelector("button");
      form.requestSubmit();
      let prevented = false;
      form.addEventListener(
        "submit",
        (event) => {
          prevented = event.defaultPrevented;
        },
        { once: true },
      );
      form.requestSubmit();
      return {
        disabled: button?.disabled,
        label: button?.textContent,
        announcement: form.querySelector("[role=status]")?.textContent,
        prevented,
      };
    });
    await expect.poll(() => posts).toBe(1);
    expect(state).toEqual({
      disabled: true,
      label: "Unlocking…",
      announcement: "Unlocking…",
      prevented: true,
    });
  } finally {
    releaseResponse();
  }
  await expect(page.getByText("Reply")).toBeVisible();
  expect(posts).toBe(1);
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`Unlock allows a deliberate retry after browser Stop · ${reducedMotion}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion });
    await page.goto("/login");
    const input = page.getByLabel("Passphrase");
    await input.fill("temporary browser test");
    await page.locator("form").evaluate((form) => {
      form.setAttribute("data-original", "");
    });
    const session = await page.context().newCDPSession(page);
    let attempts = 0;
    await page.route("**/login", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      attempts++;
      if (attempts === 1) {
        await session.send("Page.stopLoading");
        return route.abort("aborted");
      }
      // A real failed attempt would change the shared server's login limit.
      return route.fulfill({
        status: 401,
        contentType: "text/html",
        body: '<label>Passphrase<input type="password" autofocus></label><p role="alert">Incorrect passphrase.</p>',
      });
    });
    const stopped = page.waitForEvent("requestfailed", (request) => request.method() === "POST");
    await page.keyboard.down("Enter");
    expect((await stopped).failure()?.errorText).toContain("ERR_ABORTED");
    await expect(page.locator("form[data-original]")).toBeVisible();
    await expect(page.getByRole("button", { name: "Unlock", exact: true })).toBeEnabled();
    await expect(page.getByRole("status")).toBeEmpty();
    await expect(input).toBeFocused();
    // The same physical press can repeat after Stop re-enables the form.
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(page.locator("form[data-original] button")).toBeEnabled();
    await expect(input).toHaveValue("temporary browser test");
    expect(attempts).toBe(1);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert")).toContainText("Incorrect passphrase");
    await expect(input).toBeFocused();
    expect(attempts).toBe(2);
  });
}
