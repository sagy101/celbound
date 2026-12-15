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
