import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferred } from "../../tests/deferred";
import { openCountryCache, type CountryCache } from "./country-cache";
import { clearCountrySession, openCountryDatabase, transact } from "./country-database";
import { clearCountryIfSignedOut } from "./country-recheck";
import { resetCookie, acknowledgeReset } from "./country-reset";

let other: CountryCache;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  other = await openCountryCache();
  await other.clear();
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  acknowledgeReset();
  other.close();
  await clearCountrySession();
});

async function holdHead() {
  const started = deferred<undefined>();
  const reply = deferred<boolean>();
  const signedBackIn = vi.fn(() => {
    started.resolve(undefined);
    return reply.promise;
  });
  const result = clearCountryIfSignedOut(signedBackIn);
  await started.promise;
  return async (renewed: boolean) => {
    reply.resolve(renewed);
    await result;
    expect(signedBackIn).toHaveBeenCalledOnce();
  };
}
async function keys() {
  const db = await openCountryDatabase();
  try {
    return await transact<IDBValidKey[]>(db, (store, done) => {
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        done(keys.result);
      };
    });
  } finally {
    db.close();
  }
}

it.each(["login", "flag", "overlap"] as const)(
  "ignores a late negative HEAD when a fresh detection replaced it at the same time (%s)",
  async (mode) => {
    await other.begin().remember("FR");
    const late = await holdHead();
    if (mode === "flag") {
      document.cookie = resetCookie(100);
      expect(await other.read()).toBeNull();
    } else await clearCountrySession();
    expect(await other.begin().remember("CA")).toBe(true);
    const fresh = mode === "overlap" ? await holdHead() : null;
    await late(false);
    if (fresh) await fresh(true);
    expect(await other.read()).toEqual({ country: "CA", saved: Date.now() });
    expect(await keys()).toEqual([0]);
  },
);

it("keeps an approved prompt made after reauthentication", async () => {
  const late = await holdHead();
  await clearCountrySession();
  const check = other.begin();
  await check.ready;
  await late(false);
  expect(await check.remember("JP")).toBe(true);
});

it("still clears an older pending check that publishes after rejection without renewal", async () => {
  const check = other.begin();
  await check.ready;
  const late = await holdHead();
  vi.setSystemTime(Date.now() + 1);
  expect(await check.remember("FR")).toBe(true);
  await late(false);
  expect(await keys()).toEqual([]);
});

it("keeps a live session and never cancels another check on a positive HEAD", async () => {
  const check = other.begin();
  await check.ready;
  const late = await holdHead();
  await late(true);
  expect(await check.remember("JP")).toBe(true);
  expect(await keys()).toEqual([0]);
});

it("reclaims an abandoned probe on the next read without extending the confirmed answer", async () => {
  const stamp = Date.now();
  await other.begin().remember("FR");
  const abandoned = await holdHead();
  expect((await keys()).length).toBeGreaterThan(1);
  vi.setSystemTime(stamp + 60_000);
  expect(await other.read()).toEqual({ country: "FR", saved: stamp });
  expect(await keys()).toEqual([0]);
  await abandoned(false);
  expect(await other.read()).toEqual({ country: "FR", saved: stamp });
});
