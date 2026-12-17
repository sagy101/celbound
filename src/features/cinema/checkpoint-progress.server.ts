import { and, eq, max } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { episodes, playbackProgress as progress, shows } from "../../db/schema";
import type { LaunchTarget } from "../../lib/cinema";

export function readCut({ episodeId, addedAt }: LaunchTarget, cut: string) {
  return getDatabase()
    .select()
    .from(progress)
    .where(
      and(eq(progress.episodeId, episodeId), eq(progress.addedAt, addedAt), eq(progress.cut, cut)),
    )
    .get();
}

// SQLite selects the row holding the sole MAX value. Revision is unique per episode.
// This is display data only. The server looks up the exact cut again at launch.
export function listPositions() {
  return getDatabase()
    .select({
      episodeId: progress.episodeId,
      addedAt: progress.addedAt,
      position: progress.position,
      duration: progress.duration,
      latest: max(progress.revision),
    })
    .from(progress)
    .innerJoin(episodes, eq(episodes.tmdbId, progress.episodeId))
    .innerJoin(shows, eq(shows.tmdbId, episodes.showId))
    .where(
      and(
        eq(episodes.active, true),
        eq(shows.addedAt, progress.addedAt),
        eq(progress.consumed, false),
      ),
    )
    .groupBy(progress.episodeId)
    .all()
    .map(({ episodeId, addedAt, position, duration }) => ({
      episodeId,
      addedAt,
      position,
      duration,
    }));
}

export function saveCut(row: Omit<typeof progress.$inferInsert, "revision">) {
  const db = getDatabase();
  const episode = eq(progress.episodeId, row.episodeId);
  const latest = db
    .select({ revision: max(progress.revision) })
    .from(progress)
    .where(episode)
    .get();
  // Undo must not let a different cut finish the episode using old evidence.
  if (row.consumed) db.update(progress).set({ consumed: true }).where(episode).run();
  const values = { ...row, revision: (latest?.revision ?? 0) + 1 };
  db.insert(progress)
    .values(values)
    .onConflictDoUpdate({
      target: [progress.episodeId, progress.addedAt, progress.cut],
      set: values,
    })
    .run();
}
