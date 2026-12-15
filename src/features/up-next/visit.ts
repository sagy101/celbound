import { eq } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";

const key = "home:visited";
export function visitSummary(
  today: string,
  db: Pick<ReturnType<typeof getDatabase>, "select"> = getDatabase(),
) {
  const current = db.select().from(kv).where(eq(kv.key, key)).get()?.value;
  const [date, previous] = current?.split(",") ?? [];
  return { previous: (date === today ? previous : date) ?? null, needsVisit: date !== today };
}

export function previousVisit(today: string, db = getDatabase()) {
  return db.transaction(
    (tx) => {
      const { previous, needsVisit } = visitSummary(today, tx);
      if (!needsVisit) return previous;
      const value = previous ? today + "," + previous : today;
      tx.insert(kv)
        .values({ key, value })
        .onConflictDoUpdate({ target: kv.key, set: { value } })
        .run();
      return previous;
    },
    { behavior: "immediate" },
  );
}
