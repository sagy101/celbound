import { createRef, useImperativeHandle } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { deferred } from "../../tests/deferred";
import { useConnection } from "./connection";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { forgetToken, hasToken, readToken, rememberToken } from "./device-token";

const closeConnection = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("./commands", () => ({
  playbackAccount: () =>
    Promise.resolve({
      grant: crypto.randomUUID(),
      preferences: { audio: "ja", subtitles: "en", revision: 0 },
      positions: [],
    }),
  closeConnection,
  saveDefaults: vi.fn(),
  deletePositions: vi.fn(),
}));

const roots: Root[] = [];
function connection() {
  const state = createRef<ReturnType<typeof useConnection>>();
  function Tab() {
    const account = useConnection(true);
    useImperativeHandle(state, () => account);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  flushSync(() => {
    root.render(<Tab />);
  });
  if (!state.current) throw Error("Connection did not mount");
  return state.current;
}

const first = "fixture-A._~-";
const second = "fixture-B";
const generic = "Device token unavailable";
const row = z.strictObject({
  key: z.instanceof(CryptoKey),
  iv: z.instanceof(ArrayBuffer),
  ciphertext: z.instanceof(ArrayBuffer),
});

async function inspect(change?: (saved: z.infer<typeof row>) => object) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("celbound.device-token");
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(new Error("Fixture open failed"));
    };
  });
  try {
    return await new Promise<z.infer<typeof row>>((resolve, reject) => {
      const transaction = db.transaction("token", "readwrite");
      const store = transaction.objectStore("token");
      const request = store.get(0);
      request.onsuccess = () => {
        const saved = row.parse(request.result);
        if (change) store.put(change(saved), 0);
        transaction.oncomplete = () => {
          resolve(saved);
        };
      };
      transaction.onabort = () => {
        reject(new Error("Fixture read failed"));
      };
    });
  } finally {
    db.close();
  }
}

beforeEach(forgetToken);
afterEach(async () => {
  for (const root of roots.splice(0)) root.unmount();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await forgetToken();
});

it("stores a nonextractable AES-GCM key and randomized ciphertext across opens", async () => {
  expect(await hasToken()).toBe(false);
  expect(await readToken()).toBeNull();
  await rememberToken(first);
  const saved = await inspect();
  expect(saved.key.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
  expect(saved.key.extractable).toBe(false);
  await expect(crypto.subtle.exportKey("raw", saved.key)).rejects.toThrow();
  expect(saved.iv.byteLength).toBe(12);
  expect(saved.ciphertext.byteLength).toBe(first.length + 16);
  expect(new TextDecoder().decode(saved.ciphertext).includes(first)).toBe(false);
  const decrypt = vi.spyOn(crypto.subtle, "decrypt");
  expect(await hasToken()).toBe(true);
  expect(decrypt).not.toHaveBeenCalled();
  expect(await readToken()).toBe(first);
  await rememberToken(first);
  const again = await inspect();
  expect(new Uint8Array(again.iv)).not.toEqual(new Uint8Array(saved.iv));
  expect(new Uint8Array(again.ciphertext)).not.toEqual(new Uint8Array(saved.ciphertext));
  await rememberToken(second);
  expect(await readToken()).toBe(second);
  await forgetToken();
  await forgetToken();
  expect(await hasToken()).toBe(false);
  expect(await readToken()).toBeNull();
});

it("rejects altered ciphertext and allows removal without decryption", async () => {
  await rememberToken(first);
  await inspect((saved) => {
    const bytes = new Uint8Array(saved.ciphertext);
    bytes[0] = bytes[0] === 0 ? 1 : 0;
    return saved;
  });
  await expect(readToken()).rejects.toThrow(generic);
  await forgetToken();
  expect(await hasToken()).toBe(false);
});

it("rejects malformed records and invalid input without exposing it", async () => {
  await rememberToken(first);
  for (const invalid of ["", "not a token", "a".repeat(257)]) {
    await expect(rememberToken(invalid)).rejects.toThrow(generic);
  }
  expect(await readToken()).toBe(first);
  await inspect((saved) => ({ ...saved, key: "invalid" }));
  await expect(readToken()).rejects.toThrow(generic);
});

it("redacts IndexedDB failures and never falls back to plaintext", async () => {
  vi.spyOn(indexedDB, "open").mockImplementation(() => {
    throw new Error(first);
  });
  for (const operation of [hasToken, readToken, forgetToken, () => rememberToken(first)]) {
    await expect(operation()).rejects.toMatchObject({ message: generic });
  }
});

it("keeps the old record when cancelled before or during a replacement", async () => {
  await rememberToken(first);
  const controller = new AbortController();
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (
    this: IDBObjectStore,
    value: object,
    key?: IDBValidKey,
  ) {
    const request = this.put(value, key);
    request.addEventListener("success", () => {
      controller.abort();
    });
    return request;
  });
  await expect(rememberToken(second, controller.signal)).rejects.toThrow(generic);
  await expect(rememberToken(second, controller.signal)).rejects.toThrow(generic);
  expect(await readToken()).toBe(first);
});

it("orders Forget after a pending save", async () => {
  await Promise.all([rememberToken(first), forgetToken()]);
  expect(await hasToken()).toBe(false);
});

it("binds decryption to this origin and validates the decrypted value", async () => {
  await rememberToken(first);
  const saved = await inspect();
  const encoder = new TextEncoder();
  const metadata = (origin: string) => encoder.encode("celbound.device-token:v1:" + origin);
  await expect(
    crypto.subtle.decrypt(
      { name: "AES-GCM", iv: saved.iv, additionalData: metadata(location.origin) },
      saved.key,
      saved.ciphertext,
    ),
  ).resolves.toHaveProperty("byteLength", first.length);
  await expect(
    crypto.subtle.decrypt(
      { name: "AES-GCM", iv: saved.iv, additionalData: metadata("https://other.invalid") },
      saved.key,
      saved.ciphertext,
    ),
  ).rejects.toThrow();
  const iv = crypto.getRandomValues(new Uint8Array(12)).buffer;
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: metadata(location.origin) },
    saved.key,
    encoder.encode("invalid token"),
  );
  await inspect(({ key }) => ({ key, iv, ciphertext }));
  await expect(readToken()).rejects.toMatchObject({ message: generic });
});

it("does not remember an earlier opt-in after another connection forgets the device", async () => {
  const profile = deferred<Response>();
  const premium = () => Response.json({ type: "premium", premium: 3600 });
  const provider = vi.fn(() => Promise.resolve(premium())).mockReturnValueOnce(profile.promise);
  vi.stubGlobal("fetch", provider);
  const a = connection();
  const b = connection();
  const pending = a.connect(first, true);
  await expect.poll(() => provider.mock.calls.length).toBe(1);
  await b.connect(second, true);
  await b.disconnect();
  expect(await b.hasSaved()).toBe(true);
  await b.forget();
  expect(await b.hasSaved()).toBe(false);
  profile.resolve(premium());
  await expect(pending).rejects.toThrow(generic);
  expect(await b.hasSaved()).toBe(false);
  expect(closeConnection).toHaveBeenCalledTimes(2);
  await b.connect(second, true);
  expect(await readToken()).toBe(second);
});

it("cancels a queued reconnect before decryption or provider access", async () => {
  const provider = vi.fn();
  vi.stubGlobal("fetch", provider);
  await rememberToken(first);
  const account = connection();
  const decrypt = vi.spyOn(crypto.subtle, "decrypt");
  const name = "celbound.device-token";
  const { pending } = await navigator.locks.request(name, async () => {
    const pending = account.connectSaved();
    await expect
      .poll(async () => (await navigator.locks.query()).pending?.some((lock) => lock.name === name))
      .toBe(true);
    await account.disconnect();
    return { pending };
  });
  await expect(pending).rejects.toThrow();
  expect(decrypt).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
  expect(closeConnection).toHaveBeenCalledOnce();
  expect(await hasToken()).toBe(true);
});

function resetStorage() {
  return new Promise<void>((resolve, reject) => {
    const drop = indexedDB.deleteDatabase("celbound.device-token");
    drop.onerror = () => {
      reject(new Error("Fixture reset failed"));
    };
    drop.onsuccess = () => {
      resolve();
    };
  });
}

it("invalidates an opt-in after Forget even if the browser clears all device storage", async () => {
  await resetStorage();
  const profile = deferred<Response>();
  const provider = vi.fn(() => profile.promise);
  vi.stubGlobal("fetch", provider);
  const account = connection();
  const pending = account.connect(first, true);
  await expect.poll(() => provider.mock.calls.length).toBe(1);
  await rememberToken(second);
  await forgetToken();
  await resetStorage();
  profile.resolve(Response.json({ type: "premium", premium: 3600 }));
  await expect(pending).rejects.toThrow(generic);
  expect(await hasToken()).toBe(false);
});

it("preserves a saved credential when adding the Forget revision to an older database", async () => {
  await rememberToken(first);
  const saved = await inspect();
  await resetStorage();
  await new Promise<void>((resolve, reject) => {
    const original = indexedDB.open("celbound.device-token", 1);
    original.onupgradeneeded = () => {
      original.result.createObjectStore("token").put(saved, 0);
    };
    original.onerror = () => {
      reject(new Error("Legacy fixture failed"));
    };
    original.onsuccess = () => {
      original.result.close();
      resolve();
    };
  });
  expect(await readToken()).toBe(first);
  await forgetToken();
  expect(await hasToken()).toBe(false);
});

it("honors cancellation at read completion before starting decryption", async () => {
  await rememberToken(first);
  const controller = new AbortController();
  const decrypt = vi.spyOn(crypto.subtle, "decrypt");
  vi.spyOn(IDBObjectStore.prototype, "getAll").mockImplementationOnce(function (
    this: IDBObjectStore,
  ) {
    this.transaction.addEventListener("complete", () => {
      controller.abort();
    });
    return this.getAll();
  });
  await expect(readToken(controller.signal)).rejects.toThrow(generic);
  expect(decrypt).not.toHaveBeenCalled();
});
