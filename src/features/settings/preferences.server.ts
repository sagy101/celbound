import { eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { shortcutsSchema } from "../../lib/shortcut";
import { emptyPreferences, preferencesSchema, type Preferences } from "./preferences";

const key = "settings.viewing";
const shortcutKey = "settings.shortcuts";
// Older releases strictly parse the viewing record. Keep its shape unchanged.
const stored = preferencesSchema.omit({ shortcuts: true }).extend({ revision: z.int().positive() });
const privateRecord = z.strictObject({ version: z.literal(1), shortcuts: shortcutsSchema });
type Reader = Pick<ReturnType<typeof getDatabase>, "select">;

// Saved shows without a regional catalog need only presence and freshness.
// Leave private service details in the authenticated preferences response.
export function shortcutStatus(db: Reader = getDatabase()) {
  const row = db
    .select({
      present: sql<number>`exists (select 1 from ${kv} where ${kv.key} = ${shortcutKey})`,
      revision: sql<number>`case when json_valid(${kv.value}) then json_extract(${kv.value}, '$.revision') end`,
    })
    .from(kv)
    .where(eq(kv.key, key))
    .get();
  return {
    hasShortcuts: !!row?.present,
    shortcutRevision: z.int().positive().safeParse(row?.revision).data ?? 0,
  };
}

export function getPreferences(db: Reader = getDatabase()): Preferences {
  // One snapshot for both records, even during a save on another device.
  const rows = db
    .select()
    .from(kv)
    .where(inArray(kv.key, [key, shortcutKey]))
    .all();
  if (!rows.length) return { ...emptyPreferences, services: [] };
  const row = rows.find((entry) => entry.key === key);
  if (!row) throw Error("Missing viewing revision");
  const viewing = stored.parse(JSON.parse(row.value));
  const record = rows.find((entry) => entry.key === shortcutKey);
  if (!record) return viewing;
  try {
    return { ...viewing, shortcuts: privateRecord.parse(JSON.parse(record.value)).shortcuts };
  } catch {
    // JSON and schema errors can contain private names or addresses.
    throw Error("Cannot read saved shortcuts");
  }
}

export function setPreferences(next: Preferences, db = getDatabase()) {
  return db.transaction(
    (tx) => {
      const current = getPreferences(tx);
      if (next.revision !== current.revision) return { saved: false, preferences: current };

      // Even clearing all choices must invalidate open editors on other devices.
      const { shortcuts, ...regional } = next;
      const viewing = stored.parse({ ...regional, revision: current.revision + 1 });
      function put(key: string, value: string) {
        tx.insert(kv)
          .values({ key, value })
          .onConflictDoUpdate({ target: kv.key, set: { value } })
          .run();
      }
      put(key, JSON.stringify(viewing));
      // A legacy client may omit shortcuts. Only an explicit empty list clears them.
      if (shortcuts !== undefined) {
        const record = privateRecord.parse({ version: 1, shortcuts });
        if (record.shortcuts.length) put(shortcutKey, JSON.stringify(record));
        else tx.delete(kv).where(eq(kv.key, shortcutKey)).run();
      }
      return { saved: true, preferences: getPreferences(tx) };
    },
    { behavior: "immediate" },
  );
}
