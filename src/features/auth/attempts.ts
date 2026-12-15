import { randomUUID } from "node:crypto";
import { and, asc, eq, like, lte } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";

const prefix = "auth:attempt:";
const windowMs = 15 * 60_000;

export function reserveAttempt(db = getDatabase(), now = Date.now()) {
  return db.transaction(
    (tx) => {
      const isAttempt = like(kv.key, prefix + "%");
      tx.delete(kv)
        .where(and(isAttempt, lte(kv.value, new Date(now - windowMs).toISOString())))
        .run();
      const attempts = tx.select().from(kv).where(isAttempt).orderBy(asc(kv.value)).limit(5).all();
      const oldest = attempts[0];
      if (attempts.length === 5 && oldest) {
        return { retryAfter: Math.ceil((Date.parse(oldest.value) + windowMs - now) / 1000) };
      }
      const key = prefix + randomUUID();
      tx.insert(kv)
        .values({ key, value: new Date(now).toISOString() })
        .run();
      return { succeeded: () => db.delete(kv).where(eq(kv.key, key)).run() };
    },
    { behavior: "immediate" },
  );
}
