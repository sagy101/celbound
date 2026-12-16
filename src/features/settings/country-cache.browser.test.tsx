import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { countryLifetime, openCountryCache, type CountryCache } from "./country-cache";
import { clearCountrySession } from "./country-database";

let first: CountryCache;
let other: CountryCache;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  first = await openCountryCache();
  other = await openCountryCache();
  await first.clear();
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  first.close();
  other.close();
  await clearCountrySession();
});

it("revokes a first check without losing a newer same-tick answer on a reopened connection", async () => {
  const old = first.begin();
  await clearCountrySession();
  other.close();
  other = await openCountryCache();
  const fresh = other.begin();
  expect(await old.remember("JP")).toBe(false);
  await old.cancel();
  expect(await fresh.remember("CA")).toBe(true);
  expect(await first.read()).toEqual({ country: "CA", saved: Date.now() });
});

it("keeps only the newest of concurrent checks and respects pre-prompt cancellation", async () => {
  const early = first.begin();
  const cleanup = early.cancel();
  expect(await early.ready).toBe(false);
  await cleanup;
  const a = first.begin(),
    b = other.begin();
  const saved = await Promise.all([a.remember("JP"), b.remember("FR")]);
  expect(saved.filter(Boolean)).toHaveLength(1);
  expect((await first.read())?.country).toBe(saved[0] ? "JP" : "FR");
});

it("expires abandoned checks after one minute and device detections after one day", async () => {
  const now = Date.now();
  await first.begin().remember("FR");
  const stale = first.begin();
  await stale.ready;
  vi.setSystemTime(now + 60_000);
  expect(await stale.remember("JP")).toBe(false);
  vi.setSystemTime(now + countryLifetime - 1);
  expect((await other.read())?.country).toBe("FR");
  vi.setSystemTime(now + countryLifetime);
  expect(await first.read()).toBeNull();
});

it("keeps a valid answer on cancellation, rejects malformed codes and clears a future answer", async () => {
  await first.begin().remember("JP");
  const check = first.begin();
  await expect(check.remember("JPN")).rejects.toThrow();
  await check.cancel();
  expect((await other.read())?.country).toBe("JP");
  vi.setSystemTime(Date.now() - 1000);
  expect(await first.read()).toBeNull();
});

it("keeps the prior answer when the publication transaction aborts", async () => {
  await first.begin().remember("FR");
  const next = first.begin();
  await next.ready;
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (
    this: IDBObjectStore,
    value: object,
    key?: IDBValidKey,
  ) {
    const request = this.put(value, key);
    request.addEventListener("success", () => {
      this.transaction.abort();
    });
    return request;
  });
  await expect(next.remember("JP")).rejects.toThrow();
  await next.cancel();
  expect((await other.read())?.country).toBe("FR");
});

it("only sends refresh notifications after a completed write or clear", async () => {
  const values: (string | null)[] = [];
  const stop = other.subscribe(() => {
    void other.read().then((value) => {
      values.push(value?.country ?? null);
    });
  });
  try {
    await first.begin().remember("JP");
    await vi.waitFor(() => {
      expect(values).toEqual(["JP"]);
    });
    await clearCountrySession();
    await vi.waitFor(() => {
      expect(values).toEqual(["JP", null]);
    });
  } finally {
    stop();
  }
});

it("clears deprecated local data alone, even if opening the cache fails", async () => {
  const key = "celbound.device-country";
  localStorage.setItem(key, "FR:" + String(Date.now()));
  localStorage.setItem(key + ".pending", "legacy");
  localStorage.setItem("other", "kept");
  try {
    vi.spyOn(indexedDB, "open").mockImplementationOnce(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    await expect(clearCountrySession()).rejects.toThrow();
    expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem(key + ".pending")).toBeNull();
    expect(localStorage.getItem("other")).toBe("kept");
  } finally {
    localStorage.removeItem("other");
  }
});

it("serializes session cleanup requested between validation and the device write", async () => {
  const check = first.begin();
  await check.ready;
  let clearing: Promise<void> | undefined;
  vi.spyOn(IDBObjectStore.prototype, "get").mockImplementationOnce(function (
    this: IDBObjectStore,
    key: IDBValidKey | IDBKeyRange,
  ) {
    const request = this.get(key);
    request.addEventListener("success", () => {
      clearing = other.clear();
    });
    return request;
  });
  await check.remember("JP");
  expect(clearing).toBeDefined();
  await clearing;
  expect(await other.read()).toBeNull();
});

it("closes a late database open instead of clearing a new session", async () => {
  let release: (() => void) | undefined;
  vi.spyOn(indexedDB, "open").mockImplementationOnce((name, version) => {
    const request = indexedDB.open(name, version);
    request.addEventListener(
      "success",
      (event) => {
        event.stopImmediatePropagation();
        release = () => {
          request.dispatchEvent(new Event("success"));
        };
      },
      { once: true },
    );
    return request;
  });
  const cleanup = clearCountrySession();
  const resume = setTimeout(() => release?.(), 1700);
  try {
    await expect(cleanup).rejects.toThrow(/timed out/);
    expect(await first.begin().remember("FR")).toBe(true);
  } finally {
    clearTimeout(resume);
    release?.();
  }
  expect(release).toBeDefined();
  expect((await other.read())?.country).toBe("FR");
}, 2500);

it("aborts a stalled clear before releasing the login form", async () => {
  await first.begin().remember("CA");
  let hold = true;
  const release = setTimeout(() => {
    hold = false;
  }, 1700);
  vi.spyOn(IDBObjectStore.prototype, "clear").mockImplementationOnce(function (
    this: IDBObjectStore,
  ) {
    const request = this.clear();
    const wait = () => {
      if (hold) this.get(0).onsuccess = wait;
    };
    wait();
    return request;
  });
  try {
    await expect(clearCountrySession()).rejects.toThrow(/timed out/);
  } finally {
    clearTimeout(release);
    hold = false;
  }
  expect((await other.read())?.country).toBe("CA");
}, 2500);

it("drops the previous country on a warm connection after login elsewhere", async () => {
  await first.begin().remember("FR");
  const prompt = other.begin();
  await prompt.ready;
  let cookie = "__Host-celbound-reset=1";
  vi.spyOn(document, "cookie", "get").mockImplementation(() => cookie);
  vi.spyOn(document, "cookie", "set").mockImplementation((value) => {
    if (value.includes("Max-Age=0")) cookie = "";
  });
  expect(await first.read()).toBeNull();
  expect(cookie).toBe("");
  expect(await prompt.remember("FR")).toBe(false);
  expect(await other.begin().remember("CA")).toBe(true);
  expect((await first.read())?.country).toBe("CA");
});

it("refuses to prompt when an unacknowledged login invalidates an open editor", async () => {
  vi.spyOn(document, "cookie", "get").mockReturnValue("__Host-celbound-reset=1");
  const prompt = first.begin();
  expect(await prompt.ready).toBe(false);
  await prompt.cancel();
});
