import { createHash } from "node:crypto";
import { z } from "zod";

// Compare the retained regular watches at the finishing revision. Include
// withdrawn episodes so changing catalog visibility alone cannot change
// the proof. A correction to an older withdrawn mark also withholds credit.
export const completionMarks = `
  SELECT group_concat(e.tmdb_id || ':' || w.changed_at, ',' ORDER BY e.tmdb_id) AS marks
  FROM episode e JOIN watch_state w ON w.episode_id=e.tmdb_id
  WHERE e.show_id=? AND e.season_number>0 AND e.air_date<=? AND w.watched=1 AND w.changed_at<=?
  HAVING SUM(w.changed_at=? AND w.source='manual')=1
`;

const proof = z.object({ marks: z.string().min(1) });
export function completionDigest(row: object) {
  return createHash("sha256").update(proof.parse(row).marks).digest("hex");
}
