import { expect, test } from "@playwright/test";
import { deferred } from "../../src/tests/deferred";

test.beforeEach(async ({ page }) => {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test");
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.locator(".key-guide:enabled").waitFor({ state: "attached" });
  await page.getByRole("link", { name: "Search", exact: true }).focus();
});

for (const modifier of ["Control", "Meta"]) {
  test(
    "holding " + modifier + " K opens Search just once through focus changes",
    async ({ page }) => {
      const input = page.getByRole("searchbox");
      const pending = deferred<undefined>();
      let requests = 0;
      await page.route("**/_serverFn/**", async (route) => {
        requests++;
        await pending.promise;
        await route.continue();
      });
      // Repeated chords must still suppress the browser's own search action.
      await page.evaluate(() => {
        window.addEventListener("keydown", (event) => {
          if (event.key === "k" && (event.ctrlKey || event.metaKey) && !event.defaultPrevented)
            document.body.dataset.nativeSearch = "true";
        });
      });
      await page.keyboard.down(modifier);
      await page.keyboard.down("k");
      await expect.poll(() => requests).toBe(1);
      await page.keyboard.down("k");
      pending.resolve(undefined);
      await expect(input).toBeFocused();
      await page.keyboard.down("k");
      await expect(page.getByText("Opening Search…")).toHaveCount(0);
      await page.keyboard.up(modifier);
      await page.keyboard.down("k");
      await page.keyboard.up("k");
      expect.soft(await page.locator("body").getAttribute("data-native-search")).toBeNull();
      expect.soft(await input.inputValue()).toBe("");
      expect(requests).toBe(1);
      await page.keyboard.press("k");
      await expect(input).toHaveValue("k");
      // The same shortcut can start inside the query. Releasing the
      // modifier first must leave the existing text intact.
      await page.keyboard.down(modifier);
      await page.keyboard.down("k");
      await expect.poll(() => requests).toBe(2);
      await page.keyboard.up(modifier);
      await page.keyboard.down("k");
      await page.keyboard.up("k");
      expect(await input.inputValue()).toBe("k");
    },
  );
}

test("a held Search slash stays out of the query but a fresh slash can repeat", async ({
  page,
}) => {
  const input = page.getByRole("searchbox");
  await page.keyboard.down("/");
  await expect(input).toBeFocused();
  await page.keyboard.down("/");
  await page.keyboard.up("/");
  expect(await input.inputValue()).toBe("");
  await page.keyboard.down("/");
  await page.keyboard.down("/");
  await page.keyboard.up("/");
  await expect(input).toHaveValue("//");
});

test("chapter and help shortcuts stay text until focus leaves Search", async ({ page }) => {
  const query = page.getByRole("searchbox");
  await page.keyboard.press("/");
  await expect(query).toBeFocused();
  await page.keyboard.press("g");
  await page.keyboard.press("l");
  await page.keyboard.press("?");
  await expect(query).toHaveValue("gl?");

  await page.getByRole("link", { name: "Search", exact: true }).focus();
  await page.keyboard.press("g");
  await page.keyboard.press("l");
  await expect(page).toHaveURL("/library");
});

for (const interruption of ["blur", "visibilitychange"]) {
  test("releases the Search key on " + interruption + " without a keyup", async ({ page }) => {
    const input = page.getByRole("searchbox");
    await page.keyboard.down("/");
    await expect(input).toBeFocused();
    await page.evaluate((name) => {
      const target = name === "blur" ? window : document;
      target.dispatchEvent(new Event(name));
    }, interruption);
    await page.keyboard.down("/");
    await page.keyboard.up("/");
    expect(await input.inputValue()).toBe("/");
  });
}

for (const motion of ["no-preference", "reduce"] as const) {
  test("Escape keeps held Shift+Slash dismissed with " + motion, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    const keys = page.keyboard;
    const dialog = page.locator("dialog.keys");
    const search = page.getByRole("link", { name: "Search", exact: true });
    await keys.down("Shift");
    await keys.down("Slash");
    await expect(dialog).toHaveJSProperty("open", true);
    await keys.press("Escape");
    await expect(search).toBeFocused();
    await keys.down("Slash");
    expect(await dialog.evaluate((sheet) => sheet.matches(":modal"))).toBe(false);
    await keys.up("Shift");
    await keys.down("Slash");
    await keys.up("Slash");
    await expect(search).toBeFocused();
    await expect(page).toHaveURL("/");
    await keys.press("Shift+Slash");
    await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
    await keys.press("Escape");
    await keys.press("/");
    await expect(page.getByRole("searchbox")).toBeFocused();
  });
}
