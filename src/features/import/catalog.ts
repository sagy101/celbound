import { eq, like } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "../../db/schema.ts";
import type { downloadShow } from "../../integrations/tmdb/client.ts";

export type HistoryDatabase = BetterSQLite3Database<typeof schema>;
export type Metadata = Pick<Awaited<ReturnType<typeof downloadShow>>, "show" | "episodes">;
type Connection = Pick<HistoryDatabase, "select" | "insert" | "update">;
const receiptPrefix = "history.dropped.";
export function readCatalog(db: Connection, additions: readonly Metadata[]) {
  const series = db.select().from(schema.shows).all();
  const entries = db.select().from(schema.episodes).where(eq(schema.episodes.active, true)).all();
  const missing = additions.filter((m) => !series.some((s) => s.tmdbId === m.show.tmdbId));
  for (const metadata of missing) {
    series.push({
      ...metadata.show,
      manualStatus: null,
      addedAt: "",
      lastActivityAt: "",
      refreshedAt: "",
    });
    entries.push(...metadata.episodes.map((e) => ({ ...e, active: true })));
  }
  const positions = new Map<string, (typeof entries)[number] | null>();
  for (const episode of entries) {
    const key = coordinate(episode.showId, episode.seasonNumber, episode.episodeNumber);
    positions.set(key, positions.has(key) ? null : episode);
  }
  const states = new Set(
    db
      .select({ id: schema.watchStates.episodeId })
      .from(schema.watchStates)
      .all()
      .map((s) => s.id),
  );
  const dropped = new Set(
    db
      .select({ key: schema.kv.key })
      .from(schema.kv)
      .where(like(schema.kv.key, receiptPrefix + "%"))
      .all()
      .map((r) => r.key),
  );
  return { series, positions, entries, states, dropped, missing };
}
export function addCatalog(db: Connection, additions: readonly Metadata[], now: string) {
  for (const { show, episodes } of additions) {
    db.insert(schema.shows)
      .values({ ...show, addedAt: now, lastActivityAt: now, refreshedAt: now })
      .run();
    for (const episode of episodes) db.insert(schema.episodes).values(episode).run();
  }
}
export function dropReceipt(showId: number) {
  return receiptPrefix + String(showId);
}

export function coordinate(show: number, season: number | null, episode: number) {
  return [show, season, episode].join("/");
}
