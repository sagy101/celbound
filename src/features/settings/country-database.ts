// The standalone login page embeds this factory without application imports.
// Keep the database version, legacy cleanup and transaction boundary in one place.
export function countryDatabase() {
  const name = "celbound.device-country";
  const table = "country";
  // Neither a stalled open nor a blocked writer should hold the login form
  // or leave a rejected screen visible indefinitely.
  const wait = 750;

  function open() {
    return new Promise<IDBDatabase>((resolve, reject) => {
      try {
        localStorage.removeItem(name + ".pending");
        localStorage.removeItem(name);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "SecurityError")) throw error;
      }
      const request = indexedDB.open(name, 1);
      let expired = false;
      const timer = setTimeout(() => {
        expired = true;
        reject(new Error("Country storage timed out"));
      }, wait);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(table, { autoIncrement: true });
      };
      request.onerror = () => {
        clearTimeout(timer);
        reject(request.error ?? new Error("Country storage unavailable"));
      };
      request.onsuccess = () => {
        clearTimeout(timer);
        const db = request.result;
        // An open cannot be canceled. Never clear a later session on arrival.
        if (expired) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          db.close();
        };
        resolve(db);
      };
    });
  }

  function transact<T>(
    db: IDBDatabase,
    run: (store: IDBObjectStore, done: (value: T) => void) => void,
  ) {
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(table, "readwrite");
      const timer = setTimeout(() => {
        reject(new Error("Country update timed out"));
        try {
          tx.abort();
        } catch (error) {
          // The commit may already have finished before event delivery.
          if (!(error instanceof DOMException && error.name === "InvalidStateError")) throw error;
        }
      }, wait);
      let result: T;
      tx.oncomplete = () => {
        clearTimeout(timer);
        resolve(result);
      };
      tx.onabort = () => {
        clearTimeout(timer);
        reject(tx.error ?? new Error("Country update canceled"));
      };
      run(tx.objectStore(table), (value) => {
        result = value;
      });
    });
  }

  function channel() {
    if (!("BroadcastChannel" in window)) return null;
    try {
      return new BroadcastChannel(name);
    } catch (error) {
      if (error instanceof DOMException && error.name === "SecurityError") return null;
      throw error;
    }
  }
  function notify() {
    const sender = channel();
    sender?.postMessage(null);
    sender?.close();
  }
  async function clear(db: IDBDatabase) {
    await transact<undefined>(db, (store) => {
      store.clear();
    });
    notify();
  }
  async function clearCountrySession() {
    const db = await open();
    try {
      await clear(db);
    } finally {
      db.close();
    }
  }
  return { open, transact, clear, clearCountrySession, channel, notify };
}
export const {
  open: openCountryDatabase,
  transact,
  clear,
  clearCountrySession,
  channel,
  notify,
} = countryDatabase();
