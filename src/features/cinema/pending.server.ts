import { eq } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { playbackSessions as sessions } from "../../db/schema";

type Session = typeof sessions.$inferSelect;
interface Opening {
  row: Session;
  previous: ReturnType<typeof writer>;
  issued: number;
  consent: () => string | null;
}

// Keep unplayed choices out of durable history. Launch order is Map insertion
// order even when two tabs open in the same millisecond.
const openings = new Map<string, Opening>();
const capacity = 128;

function writer(episodeId: number) {
  return getDatabase()
    .select({ session: sessions.session, expiresAt: sessions.expiresAt })
    .from(sessions)
    .where(eq(sessions.episodeId, episodeId))
    .get();
}

function expired(opening: Opening, now: number) {
  return now < opening.issued || now >= opening.row.expiresAt;
}

export function stage(row: Session, consent: Opening["consent"]) {
  const issued = Date.now();
  for (const [id, opening] of openings) if (expired(opening, issued)) openings.delete(id);
  const oldest = openings.keys().next();
  if (openings.size >= capacity && !oldest.done) openings.delete(oldest.value);
  openings.set(row.session, { row, previous: writer(row.episodeId), issued, consent });
}

// Called under the same immediate transaction as the first checkpoint.
export function pendingSession(id: string, owner: string): Session | undefined {
  const opening = openings.get(id);
  if (opening?.row.owner !== owner || expired(opening, Date.now())) return;
  const { row, previous, consent } = opening;
  const active = writer(row.episodeId);
  // Other episodes can prune an expired row while the player is loading.
  if (active ? active.session !== previous?.session : previous && Date.now() < previous.expiresAt)
    return;
  // Erasure or re-enrollment before first play must not restore an old link.
  return row.consent && row.consent !== consent() ? { ...row, consent: null } : row;
}

// Only after commit. Earlier launches may never take the writer back. Later
// launches that saw the same writer can still supersede this one on first play.
export function confirmed(id: string) {
  const accepted = openings.get(id);
  if (!accepted) return;
  let newer = false;
  for (const [key, opening] of openings) {
    if (opening.row.episodeId !== accepted.row.episodeId) continue;
    if (!newer) openings.delete(key);
    else if (opening.previous?.session === accepted.previous?.session)
      opening.previous = accepted.row;
    if (key === id) newer = true;
  }
}

export function cancelOpenings(owner: string, removed: Set<string>) {
  for (const [key, opening] of openings) {
    if (opening.row.owner === owner) openings.delete(key);
    else if (opening.previous && removed.has(opening.previous.session))
      opening.previous = undefined;
  }
}

export function eraseOpenings() {
  openings.clear();
}
