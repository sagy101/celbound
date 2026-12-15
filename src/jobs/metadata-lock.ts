import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { getDatabase } from "../db/client";
import { kv } from "../db/schema";

const key = "jobs.metadata-refresh";
const leaseMs = 5 * 60 * 1000;

export async function withMetadataLock<T>(
  now: () => number,
  work: (checkOwnership: () => void) => Promise<T>,
) {
  const db = getDatabase();
  const owner = randomUUID();
  const value = () => JSON.stringify({ owner, expiresAt: now() + leaseMs });
  const lease = { key, value: value() };
  const claimed = db
    .insert(kv)
    .values(lease)
    .onConflictDoUpdate({
      target: kv.key,
      set: { value: lease.value },
      setWhere: sql`json_extract(${kv.value}, '$.expiresAt') <= ${now()}`,
    })
    .run();
  if (!claimed.changes) return { status: "locked" } as const;
  const owned = and(eq(kv.key, key), sql`json_extract(${kv.value}, '$.owner') = ${owner}`);
  function renew() {
    if (!db.update(kv).set({ value: value() }).where(owned).run().changes)
      throw new Error("Metadata refresh lost its lease.");
  }
  // A single show's season downloads can take longer than the crash-recovery window.
  let renewalError: Error | null = null;
  const timer = setInterval(() => {
    try {
      renew();
    } catch (error) {
      renewalError = new Error("Cannot renew metadata refresh lease.", { cause: error });
      clearInterval(timer);
    }
  }, leaseMs / 3).unref();
  try {
    return await work(() => {
      if (renewalError) throw renewalError;
      renew();
    });
  } finally {
    clearInterval(timer);
    db.delete(kv).where(owned).run();
  }
}
