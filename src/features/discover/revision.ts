import { createHash } from "node:crypto";
import { getDatabase } from "../../db/client";
import { shows } from "../../db/schema";
import { finishVotes } from "../show/finish-votes";
import { dismissedReleases } from "./state";

// Cheap authenticated read. A changed library, a dismissal or a new issue invalidates the
// browser's last edition without running discovery or recording an impression on a warm visit.
export function editionSnapshot() {
  const library = getDatabase()
    .select({
      id: shows.tmdbId,
      status: shows.manualStatus,
      activity: shows.lastActivityAt,
      refresh: shows.refreshedAt,
    })
    .from(shows)
    .orderBy(shows.tmdbId)
    .all();
  const dismissed = [...dismissedReleases()];
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
        new Date().toISOString().slice(0, 10),
        library,
        dismissed,
        [...finishVotes()],
      ]),
    )
    .digest("hex");
  return {
    revision,
    eligibility: {
      tracked: library.map((show) => show.id),
      dropped: library.filter((show) => show.status === "dropped").map((show) => show.id),
      dismissed,
    },
  };
}

export function editionRevision() {
  return editionSnapshot().revision;
}
