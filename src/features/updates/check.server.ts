import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { fetchReleases } from "../../integrations/github/releases";
import { getAppVersion } from "../../lib/version";
import {
  defaultChannel,
  isRelease,
  latestRelease,
  releasesUrl,
  type UpdateResult,
  type updateRequest,
} from "./releases";

const key = "updates.releases";
const notesLimit = 800;
const cache = z.strictObject({
  checked: z.int().nonnegative(),
  releases: z
    .array(
      z.strictObject({
        tag: z.string().refine(isRelease),
        notes: z.string().max(notesLimit),
      }),
    )
    .max(100)
    .nullable(),
});
type Database = ReturnType<typeof getDatabase>;
type Feed = z.infer<typeof cache>["releases"];
const pending = new WeakMap<Database, Promise<Feed>>();

async function refresh(db: Database) {
  const published = await fetchReleases();
  const releases =
    published
      ?.filter(
        (item) =>
          !item.draft &&
          item.published_at &&
          isRelease(item.tag_name) &&
          item.prerelease === (defaultChannel(item.tag_name) === "rc") &&
          item.html_url === releasesUrl + "/tag/" + item.tag_name,
      )
      .map(({ tag_name, body }) => ({ tag: tag_name, notes: (body ?? "").slice(0, notesLimit) })) ??
    null;
  // A failed check also starts the cooldown. Store no upstream headers or links.
  const value = JSON.stringify({ checked: Date.now(), releases });
  db.insert(kv).values({ key, value }).onConflictDoUpdate({ target: kv.key, set: { value } }).run();
  return releases;
}

async function readFeed(db: Database, maxAge: number) {
  const active = pending.get(db);
  if (active) return active;
  const row = db.select().from(kv).where(eq(kv.key, key)).get();
  if (row) {
    const { checked, releases } = cache.parse(JSON.parse(row.value));
    if (Date.now() - checked < maxAge) return releases;
  }
  const request = refresh(db).finally(() => pending.delete(db));
  pending.set(db, request);
  return request;
}

export async function checkUpdates(
  { channel, mode }: z.infer<typeof updateRequest>,
  db = getDatabase(),
  current = getAppVersion(),
): Promise<UpdateResult> {
  if (!isRelease(current)) return { current, status: "unknown", release: null };
  const feed = await readFeed(db, mode === "daily" ? 86_400_000 : 60_000);
  if (!feed) return { current, status: "unavailable", release: null };
  const release = latestRelease(current, channel, feed);
  return { current, status: release ? "available" : "current", release };
}
