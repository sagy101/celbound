import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import { readPreferences } from "./commands";
import { openCountryCache, type CountryCache } from "./country-cache";
import { locateCountry } from "./location";
import { emptyPreferences } from "./preferences";
import { useViewingPreferences } from "./use-viewing-preferences";

vi.mock("./commands", () => ({ readPreferences: vi.fn() }));
vi.mock(import("./location"), async (original) => ({
  ...(await original()),
  locateCountry: vi.fn(),
}));

type Account = Awaited<ReturnType<typeof readPreferences>>;
const automatic: Account = { ...emptyPreferences, catalog: "tmdb-configured" };
const manual: Account = { ...automatic, country: "US", services: [11], revision: 1 };

let cache: CountryCache;
let unmount: () => void;
const locate = page.getByRole("button", { name: "Locate" });

beforeEach(async () => {
  vi.resetAllMocks();
  vi.mocked(readPreferences).mockResolvedValue(automatic);
  cache = await openCountryCache();
  await cache.clear();
});

afterEach(async () => {
  unmount();
  await cache.clear();
  cache.close();
});

function render() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => {
    root.unmount();
    host.remove();
  };
  let result: Promise<string> | undefined;
  function Editor() {
    const account = useViewingPreferences(true);
    return (
      <>
        <button
          disabled={account.status !== "ready" || account.devicePending}
          onClick={() => {
            result = account.locate().catch(() => "canceled");
          }}
        >
          Locate
        </button>
        <button onClick={account.cancelLocation}>Cancel</button>
        <output>{account.preferences.country ?? account.deviceCountry ?? "none"}</output>
        {!account.shortcutsLoading && account.status === "ready" && (
          <span>{account.preferences.shortcuts?.[0]?.name}</span>
        )}
      </>
    );
  }
  flushSync(() => {
    root.render(<Editor />);
  });
  return () => result;
}

it("never reopens the account when a location prompt completes after leaving Settings", async () => {
  const answer = deferred<string>();
  vi.mocked(locateCountry).mockReturnValue(answer.promise);
  const result = render();
  await locate.click();
  await expect.poll(() => vi.mocked(locateCountry).mock.calls.length).toBe(1);
  unmount();
  answer.resolve("JP");
  expect(await result()).toBe("canceled");
  expect(readPreferences).toHaveBeenCalledOnce();
  expect(await cache.read()).toBeNull();
});

it("keeps an observed manual override ahead of a held approval from an older revision", async () => {
  const approval = deferred<Account>();
  vi.mocked(locateCountry).mockResolvedValue("JP");
  const result = render();
  await expect.element(locate).toBeEnabled();
  vi.mocked(readPreferences).mockReturnValueOnce(approval.promise);
  await locate.click();
  await expect.poll(() => vi.mocked(readPreferences).mock.calls.length).toBe(2);
  vi.mocked(readPreferences).mockResolvedValue(manual);
  window.dispatchEvent(new Event("online"));
  await expect.element(page.getByText("US")).toBeVisible();
  approval.resolve(automatic);
  expect(await result()).toBe("canceled");
  expect(await cache.read()).toBeNull();
  await expect.element(page.getByText("US")).toBeVisible();
});

it("does not publish a previously approved answer after another connection clears", async () => {
  const approval = deferred<Account>();
  vi.mocked(locateCountry).mockResolvedValue("JP");
  const result = render();
  await expect.element(locate).toBeEnabled();
  vi.mocked(readPreferences).mockReturnValueOnce(approval.promise);
  await locate.click();
  await expect.poll(() => vi.mocked(readPreferences).mock.calls.length).toBe(2);
  await cache.clear();
  approval.resolve(automatic);
  expect(await result()).toBe("canceled");
  expect(await cache.read()).toBeNull();
});

it("refreshes Automatic after a late cancellation of an already written detection", async () => {
  vi.mocked(locateCountry).mockResolvedValue("JP");
  const result = render();
  await expect.element(locate).toBeEnabled();
  const cancel = page.getByRole("button", { name: "Cancel" }).element();
  // The write has succeeded but the transaction has not yet reported completion.
  const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (
    this: IDBObjectStore,
    value: object,
    key?: IDBValidKey,
  ) {
    const request = this.put(value, key);
    request.addEventListener("success", () => {
      cancel.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    return request;
  });
  try {
    await locate.click();
    expect(await result()).toBe("canceled");
    expect((await cache.read())?.country).toBe("JP");
    await expect.element(page.getByText("JP"), { timeout: 1500 }).toBeVisible();
  } finally {
    put.mockRestore();
  }
});

it("withdraws a detection on page hide, then rereads on restore without another prompt", async () => {
  vi.mocked(locateCountry).mockResolvedValue("FR");
  const result = render();
  await locate.click();
  await expect.element(page.getByText("FR")).toBeVisible();
  expect(await result()).toBe("FR");
  window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
  await expect.element(page.getByText("none")).toBeVisible();
  const fresh = cache.begin();
  await fresh.ready;
  expect(await fresh.remember("CA")).toBe(true);
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  await expect.element(page.getByText("CA")).toBeVisible();
  expect(locateCountry).toHaveBeenCalledOnce();
});

it("shows a successful local detection even without a broadcast channel", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(window, "BroadcastChannel");
  Reflect.deleteProperty(window, "BroadcastChannel");
  try {
    vi.mocked(locateCountry).mockResolvedValue("CA");
    const result = render();
    await locate.click();
    expect(await result()).toBe("CA");
    await expect.element(page.getByText("CA"), { timeout: 1500 }).toBeVisible();
  } finally {
    if (descriptor) Object.defineProperty(window, "BroadcastChannel", descriptor);
  }
});

it("keeps manual preferences usable without prompting when local storage is blocked", async () => {
  const open = vi.spyOn(IDBFactory.prototype, "open").mockImplementation(() => {
    throw new DOMException("Blocked", "SecurityError");
  });
  try {
    vi.mocked(readPreferences).mockResolvedValue(manual);
    const result = render();
    await expect.element(page.getByText("US")).toBeVisible();
    await locate.click();
    expect(await result()).toBe("canceled");
    expect(locateCountry).not.toHaveBeenCalled();
    await expect.element(page.getByText("US")).toBeVisible();
  } finally {
    open.mockRestore();
  }
});

it("does not restart a closed editor when delayed approval reports a changed account", async () => {
  const approval = deferred<Account>();
  vi.mocked(locateCountry).mockResolvedValue("JP");
  const result = render();
  await expect.element(locate).toBeEnabled();
  vi.mocked(readPreferences).mockReturnValueOnce(approval.promise);
  await locate.click();
  await expect.poll(() => vi.mocked(readPreferences).mock.calls.length).toBe(2);
  unmount();
  approval.resolve(manual);
  expect(await result()).toBe("canceled");
  expect(readPreferences).toHaveBeenCalledTimes(2);
  expect(await cache.read()).toBeNull();
});

it("withholds shortcut destinations until a foreground refresh confirms the saved list", async () => {
  const shortcut = {
    id: crypto.randomUUID(),
    name: "Paper Airship",
    origin: "https://airship.example",
    mode: "title",
  } as const;
  const pending = deferred<Account>();
  vi.mocked(readPreferences)
    .mockResolvedValueOnce({ ...automatic, revision: 1, shortcuts: [shortcut] })
    .mockReturnValueOnce(pending.promise);
  render();
  const service = page.getByText(shortcut.name);
  await expect.element(service).toBeVisible();
  await expect.element(locate).toBeEnabled();
  window.dispatchEvent(new Event("online"));
  await expect.element(service, { timeout: 1200 }).not.toBeInTheDocument();
  await expect.element(locate).toBeEnabled();
  pending.resolve({
    ...automatic,
    revision: 2,
    shortcuts: [{ ...shortcut, name: "Second edition" }],
  });
  await expect.element(page.getByText("Second edition")).toBeVisible();
});
