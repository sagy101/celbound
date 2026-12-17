import { expect, test, type Page, type Route } from "@playwright/test";
import { unlockHome } from "../e2e/app-fixture";
import { button, cinemaFixture } from "./cinema-fixture";

test.use({ reducedMotion: "reduce" });

const account = "https://api.real-debrid.com/rest/1.0/user";
const remember = (page: Page) => page.getByRole("checkbox", { name: /Remember this device/ });
const field = (page: Page) => page.getByLabel("Real-Debrid API token");

async function offline(page: Page, baseURL: string | undefined) {
  const external: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== baseURL) external.push(request.method());
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (new URL(request.url()).origin !== baseURL) return route.abort();
    const traffic = [request.url(), await request.allHeaders(), request.postData()];
    expect(JSON.stringify(traffic).includes(fixture.token)).toBe(false);
    return route.continue();
  });
  const fixture = await cinemaFixture(page);
  return { ...fixture, external };
}

async function settings(page: Page) {
  await expect(page.locator(".key-guide:enabled")).toBeAttached();
  await button(page, "Settings").click();
}

async function reloadSettings(page: Page) {
  // Reloading an open sheet restores that history entry.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
  await page.reload();
  await settings(page);
}

async function expectEntry(page: Page) {
  await expect(field(page)).toHaveAttribute("type", "password");
  await expect(field(page)).toHaveValue("");
  await expect(remember(page)).toBeVisible();
  await expect(remember(page)).not.toBeChecked();
  await expect(button(page, "Reconnect Real-Debrid")).toHaveCount(0);
}

// Read Chromium's stored objects independently of the application's token reader.
async function checkStorage(page: Page, token: string, saved: boolean) {
  const state = await page.evaluate(async (secret) => {
    const plain = JSON.stringify([localStorage, sessionStorage, document.cookie]).includes(secret);
    const name = "celbound.device-token";
    if (!(await indexedDB.databases()).some((db) => db.name === name))
      return { plain, entries: [] };
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(new Error("Cannot inspect device storage"));
      };
    });
    try {
      function encrypted(value: object) {
        return (
          Object.keys(value).length === 3 &&
          "key" in value &&
          value.key instanceof CryptoKey &&
          value.key.algorithm.name === "AES-GCM" &&
          !value.key.extractable &&
          "iv" in value &&
          value.iv instanceof ArrayBuffer &&
          value.iv.byteLength === 12 &&
          "ciphertext" in value &&
          value.ciphertext instanceof ArrayBuffer &&
          value.ciphertext.byteLength === secret.length + 16 &&
          !new TextDecoder().decode(value.ciphertext).includes(secret)
        );
      }
      const entries = await new Promise<boolean[]>((resolve, reject) => {
        const request = db.transaction("token").objectStore("token").getAll();
        request.onsuccess = () => {
          resolve(request.result.map(encrypted));
        };
        request.onerror = () => {
          reject(new Error("Cannot inspect device record"));
        };
      });
      return { plain, entries };
    } finally {
      db.close();
    }
  }, token);
  expect(state).toEqual({
    plain: false,
    entries: saved ? [true] : [],
  });
}

async function pendingConnection(page: Page, token: string) {
  await remember(page).check();
  await field(page).fill(token);
  const pending: Route[] = [];
  await page.route(
    account,
    (route) => {
      pending.push(route);
    },
    { times: 1 },
  );
  await button(page, "Connect Real-Debrid").click();
  await expect.poll(() => pending.length).toBe(1);
  const [profile] = pending;
  if (!profile) throw Error("Expected an account check");
  await checkStorage(page, token, false);
  return profile;
}

test("the default connection leaves no device token after reload", async ({ page, baseURL }) => {
  const fixture = await offline(page, baseURL);
  await unlockHome(page);
  await settings(page);
  await expectEntry(page);
  await field(page).fill(fixture.token);
  await button(page, "Connect Real-Debrid").click();
  await expect(button(page, "Test player")).toBeVisible();
  await checkStorage(page, fixture.token, false);
  const requests = [...fixture.external];
  await reloadSettings(page);
  await expectEntry(page);
  await checkStorage(page, fixture.token, false);
  expect(fixture.external).toEqual(requests);
  expect(fixture.calls).toEqual(["user"]);
});

test("remembering requires successful authorization and a deliberate reconnect on a new page", async ({
  page,
  baseURL,
}) => {
  const fixture = await offline(page, baseURL);
  await unlockHome(page);
  await settings(page);
  await expectEntry(page);
  const profile = await pendingConnection(page, fixture.token);
  await profile.fallback();
  await expect(button(page, "Test player")).toBeVisible();
  await checkStorage(page, fixture.token, true);
  expect(fixture.calls).toEqual(["user"]);
  const requests = [...fixture.external];
  await reloadSettings(page);
  await expect(button(page, "Reconnect Real-Debrid")).toBeVisible();
  expect(fixture.external).toEqual(requests);

  const fresh = await page.context().newPage();
  const next = await offline(fresh, baseURL);
  await fresh.goto("/");
  await settings(fresh);
  const reconnect = button(fresh, "Reconnect Real-Debrid");
  await expect(reconnect).toBeEnabled();
  await expect(field(fresh)).toHaveCount(0);
  expect(next.external).toEqual([]);
  await reconnect.click();
  await expect(button(fresh, "Test player")).toBeVisible();
  expect(next.calls).toEqual(["user"]);
  await button(fresh, "Disconnect").click();
  await expect(reconnect).toBeEnabled();
  await checkStorage(fresh, next.token, true);
  await button(fresh, "Forget this device").click();
  await expectEntry(fresh);
  await checkStorage(fresh, next.token, false);
  await reloadSettings(page);
  await expectEntry(page);
  expect(fixture.external).toEqual(requests);
  expect(next.calls).toEqual(["user"]);
});

test("a rejected token never becomes a remembered account", async ({ page, baseURL }) => {
  const fixture = await offline(page, baseURL);
  await unlockHome(page);
  await settings(page);
  await remember(page).check();
  const rejected = fixture.token + "-rejected";
  await field(page).fill(rejected);
  await button(page, "Connect Real-Debrid").click();
  await expect(page.getByText(/Couldn’t connect/)).toBeVisible();
  await checkStorage(page, rejected, false);
  await reloadSettings(page);
  await expectEntry(page);
  expect(fixture.calls).toEqual(["user"]);
});

test("canceling a pending account check prevents a device save", async ({ page, baseURL }) => {
  const fixture = await offline(page, baseURL);
  await unlockHome(page);
  await settings(page);
  const profile = await pendingConnection(page, fixture.token);
  await button(page, "Cancel connection").click();
  await profile.fallback();
  await expect(button(page, "Connect Real-Debrid")).toBeEnabled();
  await checkStorage(page, fixture.token, false);
  await reloadSettings(page);
  await expectEntry(page);
});
