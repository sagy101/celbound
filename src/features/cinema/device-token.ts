import { z } from "zod";

const name = "celbound.device-token";
const tokenFormat = z.string().regex(/^[A-Za-z0-9._~-]{1,256}$/);
const record = z.lazy(() =>
  z.strictObject({
    key: z
      .instanceof(CryptoKey)
      .refine(
        (key) => !key.extractable && key.algorithm.name === "AES-GCM" && key.type === "secret",
      ),
    iv: z.instanceof(ArrayBuffer).refine((value) => value.byteLength === 12),
    ciphertext: z
      .instanceof(ArrayBuffer)
      .refine((value) => value.byteLength >= 17 && value.byteLength <= 272),
  }),
);

function parameters(iv: ArrayBuffer) {
  const additionalData = new TextEncoder().encode(name + ":v1:" + location.origin);
  return { name: "AES-GCM", iv, additionalData };
}

function open(signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 2);
    const abort = () => {
      reject(new Error());
    };
    signal.addEventListener("abort", abort, { once: true });
    request.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion < 1) request.result.createObjectStore("token");
      request.result.createObjectStore("revision").add(null, crypto.randomUUID());
    };
    request.onerror = () => {
      signal.removeEventListener("abort", abort);
      reject(new Error());
    };
    request.onsuccess = () => {
      signal.removeEventListener("abort", abort);
      if (signal.aborted) request.result.close();
      else resolve(request.result);
    };
  });
}

async function transact<T>(
  signal: AbortSignal,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await open(signal);
  try {
    signal.throwIfAborted();
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(["token", "revision"], mode);
      const request = run(tx.objectStore("token"));
      const abort = () => {
        try {
          tx.abort();
        } catch (error) {
          // Commit can finish before the browser dispatches the complete event.
          if (!(error instanceof DOMException && error.name === "InvalidStateError")) throw error;
        }
      };
      signal.addEventListener("abort", abort, { once: true });
      tx.oncomplete = () => {
        signal.removeEventListener("abort", abort);
        resolve(request.result);
      };
      tx.onabort = () => {
        signal.removeEventListener("abort", abort);
        reject(new Error());
      };
    });
  } finally {
    db.close();
  }
}

// Hold the origin's lock across asynchronous encryption and commit, so a later
// Forget in any tab cannot be overtaken by an earlier save.
async function locked<T>(
  run: (signal: AbortSignal) => Promise<T>,
  cancel?: AbortSignal,
): Promise<T> {
  try {
    const timeout = AbortSignal.timeout(5000);
    const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout;
    return await navigator.locks.request(name, { signal }, () => run(signal));
  } catch {
    // Never forward storage, validation or crypto details to the caller.
    throw new Error("Device token unavailable");
  }
}

// Capture the device revision before authorization. A fresh database must never
// match a pending save from before the browser cleared its storage.
export function tokenRevision(signal: AbortSignal) {
  return locked(async (operation) => {
    const [key] = await transact(operation, "readonly", (store) =>
      store.transaction.objectStore("revision").getAllKeys(),
    );
    return z.uuidv4().parse(key);
  }, signal);
}

export function rememberToken(
  token: string,
  signal?: AbortSignal,
  expected?: string,
): Promise<void> {
  return locked(async (operation) => {
    const bytes = new TextEncoder().encode(tokenFormat.parse(token));
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    const iv = crypto.getRandomValues(new Uint8Array(12)).buffer;
    const ciphertext = await crypto.subtle.encrypt(parameters(iv), key, bytes);
    // Compare and save in one transaction, including when storage is cleared
    // independently of the origin's Web Lock.
    await transact(operation, "readwrite", (store) => {
      const current = store.transaction.objectStore("revision").getAllKeys();
      current.onsuccess = () => {
        if (expected !== undefined && current.result[0] !== expected) store.transaction.abort();
        else store.put({ key, iv, ciphertext }, 0);
      };
      return current;
    });
  }, signal);
}

export function hasToken(): Promise<boolean> {
  return locked(
    async (signal) => (await transact(signal, "readonly", (store) => store.count(0))) === 1,
  );
}

export function readToken(cancel?: AbortSignal): Promise<string | null> {
  return locked(async (signal) => {
    const [saved] = z
      .array(record)
      .max(1)
      .parse(await transact(signal, "readonly", (store) => store.getAll(0, 1)));
    signal.throwIfAborted();
    if (!saved) return null;
    const bytes = await crypto.subtle.decrypt(parameters(saved.iv), saved.key, saved.ciphertext);
    return tokenFormat.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  }, cancel);
}

export function forgetToken(): Promise<void> {
  return locked(async (signal) => {
    await transact(signal, "readwrite", (store) => {
      const revisions = store.transaction.objectStore("revision");
      revisions.clear();
      revisions.add(null, crypto.randomUUID());
      return store.delete(0);
    });
  });
}
