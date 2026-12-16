import { resetDue, acknowledgeReset } from "./country-reset";
import { z } from "zod";
import { openCountryDatabase, transact, clear, channel, notify } from "./country-database";

export const countryLifetime = 24 * 60 * 60 * 1000;
const pendingLifetime = 60_000;
const code = z.string().regex(/^[A-Z]{2}$/);
const savedCountry = z.strictObject({ country: code, saved: z.int() });
type Detection = z.infer<typeof savedCountry>;
export interface CountryCheck {
  ready: Promise<boolean>;
  remember(country: string): Promise<boolean>;
  cancel(): Promise<void>;
}
export interface CountryCache {
  read(): Promise<Detection | null>;
  begin(refreshOrigin?: () => void): CountryCheck;
  subscribe(listener: () => void): () => void;
  clear(): Promise<void>;
  close(): void;
}

function fresh(time: number, lifetime: number) {
  const age = Date.now() - time;
  return age >= 0 && age < lifetime;
}

// Key zero holds the confirmed answer. Only the latest request has a
// positive generated key. Its sole value is the start time.
async function read(db: IDBDatabase) {
  const answer = await readStored(db);
  if (!resetDue()) return answer;
  // A second tab could already have acknowledged this login and saved a
  // new answer while we waited for the write lock. Check under that lock.
  const cleared = await transact<boolean>(db, (store, done) => {
    store.getKey(0).onsuccess = () => {
      const pending = resetDue();
      if (pending) store.clear();
      done(pending);
    };
  });
  if (!cleared) return readStored(db);
  acknowledgeReset();
  notify();
  return null;
}

function readStored(db: IDBDatabase) {
  return transact<Detection | null>(db, (store, done) => {
    const request = store.get(0);
    request.onsuccess = () => {
      const result = savedCountry.safeParse(request.result);
      if (result.success && fresh(result.data.saved, countryLifetime)) done(result.data);
      else {
        if (request.result !== undefined) store.delete(0);
        done(null);
      }
    };
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      if (row.key !== 0 && !(typeof row.value === "number" && fresh(row.value, pendingLifetime)))
        row.delete();
      row.continue();
    };
  });
}

export async function openCountryCache(): Promise<CountryCache> {
  const db = await openCountryDatabase();
  const subscriptions = new Set<BroadcastChannel>();
  let closing = false;
  let cleanups = 0;
  function close() {
    closing = true;
    for (const listener of subscriptions) listener.close();
    subscriptions.clear();
    if (!cleanups) db.close();
  }
  function begin(refreshOrigin?: () => void): CountryCheck {
    const started = Date.now();
    let canceled = false;
    const registration = transact<IDBValidKey>(db, (store, done) => {
      store.delete(IDBKeyRange.lowerBound(1));
      const request = store.add(started);
      request.onsuccess = () => {
        done(request.result);
      };
    });
    return {
      ready: registration.then(() => !canceled && !resetDue()),
      async remember(country) {
        code.parse(country);
        const key = await registration;
        // Never await another operation between this read and the write.
        const saved = await transact<boolean>(db, (store, done) => {
          const request = store.get(key);
          request.onsuccess = () => {
            const current =
              !canceled &&
              !resetDue() &&
              request.result === started &&
              fresh(started, pendingLifetime);
            if (current) store.put({ country, saved: Date.now() }, 0);
            store.delete(key);
            done(current);
          };
        });
        if (saved) {
          // Broadcast from the detecting observer so only peers receive the message.
          const sender = Array.from(subscriptions).find(
            (updates) => updates.onmessage === refreshOrigin,
          );
          if (sender) sender.postMessage(null);
          else notify();
          // A committed change still matters after a late cancellation or without a channel.
          refreshOrigin?.();
        }
        return saved;
      },
      async cancel() {
        if (canceled) return;
        canceled = true;
        cleanups++;
        try {
          const key = await registration;
          await transact<undefined>(db, (store) => {
            store.delete(key);
          });
        } finally {
          cleanups--;
          if (closing && !cleanups) db.close();
        }
      },
    };
  }
  return {
    begin,
    read: () => read(db),
    clear: () => clear(db),
    close,
    subscribe(listener) {
      const updates = channel();
      if (!updates) return () => undefined;
      updates.onmessage = listener;
      subscriptions.add(updates);
      return () => {
        updates.close();
        subscriptions.delete(updates);
      };
    },
  };
}
