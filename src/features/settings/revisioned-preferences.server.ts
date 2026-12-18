import { eq } from "drizzle-orm";
import type { z } from "zod";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";

export function revisionedPreferences<T extends { revision: number }>(
  key: string,
  defaults: () => T,
  stored: z.ZodType<T>,
) {
  function read(db: Pick<ReturnType<typeof getDatabase>, "select"> = getDatabase()): T {
    const row = db.select().from(kv).where(eq(kv.key, key)).get();
    return row ? stored.parse(JSON.parse(row.value)) : defaults();
  }

  function save(next: T, db = getDatabase()) {
    return db.transaction(
      (tx) => {
        const current = read(tx);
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

  return { read, save };
}
