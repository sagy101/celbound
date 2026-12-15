import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { emptyPreferences, preferencesSchema, type Preferences } from "./preferences";

const key = "settings.viewing";
const stored = preferencesSchema.extend({ revision: z.int().positive() });

export function getPreferences(
  db: Pick<ReturnType<typeof getDatabase>, "select"> = getDatabase(),
): Preferences {
  const row = db.select().from(kv).where(eq(kv.key, key)).get();
  return row ? stored.parse(JSON.parse(row.value)) : { ...emptyPreferences, services: [] };
}

export function setPreferences(next: Preferences, db = getDatabase()) {
  return db.transaction(
    (tx) => {
      const current = getPreferences(tx);
      if (next.revision !== current.revision) return { saved: false, preferences: current };

      // Even clearing all choices must invalidate open editors on other devices.
      const preferences = stored.parse({ ...next, revision: current.revision + 1 });
      const value = JSON.stringify(preferences);
      tx.insert(kv)
        .values({ key, value })
        .onConflictDoUpdate({ target: kv.key, set: { value } })
        .run();
      return { saved: true, preferences };
    },
    { behavior: "immediate" },
  );
}
