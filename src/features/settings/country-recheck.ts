import { notify, openCountryDatabase, transact } from "./country-database";

// Session checks must survive a concurrent location prompt, but never an Unlock.
// Reserve a negative key from the same local sequence as positive prompt keys.
// Clearing the store revokes both, even for two sign-ins in the same clock tick.
function register(db: IDBDatabase) {
  return transact<number>(db, (store, done) => {
    const started = Date.now();
    const request = store.add(started);
    request.onsuccess = () => {
      const key = Number(request.result);
      store.delete(key);
      store.put(started, -key);
      done(-key);
    };
  });
}

export async function clearCountryIfSignedOut(signedBackIn: () => Promise<boolean>) {
  const db = await openCountryDatabase();
  try {
    const key = await register(db);
    const renewed = await signedBackIn();
    const cleared = await transact<boolean>(db, (store, done) => {
      const request = store.getKey(key);
      request.onsuccess = () => {
        const current = !renewed && request.result === key;
        if (current) store.clear();
        else store.delete(key);
        done(current);
      };
    });
    if (cleared) notify();
  } finally {
    db.close();
  }
}
