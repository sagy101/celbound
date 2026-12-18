import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { endPlayback } from "./checkpoint.server";

const prefix = "cinema/grant/";
const lifetime = 2 * 60 * 60 * 1000;

// The database lookup key must never double as the key used to sign a media choice.
function connection(owner: string, grant: string) {
  if (!owner || !/^[a-f0-9]{64}$/.test(grant)) throw Error("Invalid playback connection.");
  const digest = (purpose: string) =>
    createHash("sha256")
      .update(JSON.stringify([purpose, owner, grant]))
      .digest("hex");
  return { key: prefix + digest("cinema/grant"), session: digest("cinema/session") };
}

export function issueGrant(owner: string): string {
  const grant = randomBytes(32).toString("hex");
  const { key } = connection(owner, grant);
  getDatabase().transaction(
    (tx) => {
      const now = Date.now();
      tx.delete(kv)
        .where(
          and(
            sql`${kv.key} GLOB ${prefix + "*"}`,
            sql`CAST(${kv.value} AS INTEGER) <= ${now - lifetime}`,
          ),
        )
        .run();
      tx.insert(kv)
        .values({ key, value: String(now) })
        .run();
    },
    { behavior: "immediate" },
  );
  return grant;
}

export function verifyGrant(owner: string, grant: string): string {
  const { key, session } = connection(owner, grant);
  const row = getDatabase().select().from(kv).where(eq(kv.key, key)).get();
  const issued = Number(row?.value);
  const age = Date.now() - issued;
  if (!Number.isSafeInteger(issued) || String(issued) !== row?.value || age < 0 || age >= lifetime)
    throw Error("Invalid playback connection.");
  return session;
}

export function revokeGrant(owner: string, grant: string) {
  const { key, session } = connection(owner, grant);
  getDatabase().transaction(
    (tx) => {
      tx.delete(kv).where(eq(kv.key, key)).run();
      // A playback session can outlive its pruned grant. Only the same login and grant can derive this owner.
      endPlayback(session);
    },
    { behavior: "immediate" },
  );
  return session;
}
