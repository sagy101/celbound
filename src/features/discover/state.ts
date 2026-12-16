import { hiddenPicks, matchesCoordinates } from "./release";
import { randomUUID } from "node:crypto";
import { firstEntries } from "./archive-pool";
import { recordReaction } from "./measurement/record-reaction";
import { z } from "zod";
import { eq, like } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { kv, shows } from "../../db/schema";
import { latestVerifiedIdMap, type TvMapping } from "../../integrations/idmap/client";
import { updateProfile, type Profile, type Observation } from "../../domain/taste/profile";

const features = z.record(z.string(), z.number());
const observation = z.object({ key: z.string(), features, at: z.number(), weight: z.number() });
const profile = z.object({
  at: z.number(),
  weights: features,
  events: z.record(z.string(), observation),
});
const pointer = z.object({
  features,
  tmdbId: z.int().positive().optional(),
  parentId: z.int().positive().optional(),
  localMatch: z.boolean().optional(),
  coordinates: z.string().optional(),
});
function read(key: string) {
  return getDatabase().select({ v: kv.value }).from(kv).where(eq(kv.key, key)).get()?.v;
}
function write(key: string, value: string) {
  getDatabase()
    .insert(kv)
    .values({ key, value })
    .onConflictDoUpdate({ target: kv.key, set: { value } })
    .run();
}
export function currentProfile(
  events: Observation[],
  now: number,
  libraryIds?: Set<string>,
): Profile {
  const stored = read("discover/profile");
  const prior = stored ? profile.parse(JSON.parse(stored)) : undefined;
  if (prior && libraryIds)
    for (const [key, event] of Object.entries(prior.events)) {
      if (key.startsWith("library:") && !libraryIds.has(key) && event.weight !== 0)
        events.push({ ...event, weight: 0, at: now });
    }
  return updateProfile(prior, events, now);
}
export function saveProfile(events: Observation[], now: number, libraryIds?: Set<string>): Profile {
  const next = currentProfile(events, now, libraryIds);
  write("discover/profile", JSON.stringify(next));
  return next;
}

// A catalog read or ranking can overlap publication in another process.
// Distinct tokens also cover publications in the same millisecond.
export function publicationId() {
  return read("discover/publication");
}

export function overlappingCards(previous: string | undefined) {
  if (publicationId() === previous) return [];
  const rows = getDatabase().select().from(kv).where(like(kv.key, "discover/anime/%")).all();
  return rows.map(({ key, value }) => ({
    id: Number(key.split("/").at(-1)),
    ...pointer.parse(JSON.parse(value)),
  }));
}

export function expireCards() {
  write("discover/publication", randomUUID());
  getDatabase().delete(kv).where(like(kv.key, "discover/anime/%")).run();
}

export function rememberCard(
  id: number,
  tmdbId: number,
  traits: Record<string, number>,
  parentId?: number,
  localMatch?: boolean,
  coordinates?: string,
) {
  write(
    "discover/anime/" + String(id),
    JSON.stringify({ features: traits, tmdbId, parentId, localMatch, coordinates }),
  );
}
// Each draw has at most fifty entries. Overlapping draws can return different
// releases, so keep their union until the next independent archive refresh.
const archiveKey = "discover/archive";
const archiveCards = z.array(
  z.object({ id: z.int().positive(), tmdbId: z.int().positive(), features }),
);
export function archivePublicationId() {
  return read("discover/archive-publication");
}
function archiveTargets() {
  const value = read(archiveKey);
  return value ? archiveCards.parse(JSON.parse(value)) : [];
}
// A correction can move a release to a later season without changing either ID.
function verifiedArchive(
  targets: z.infer<typeof archiveCards>,
  mapping: ReadonlyMap<number, TvMapping>,
) {
  if (!targets.length) return targets;
  const starts = firstEntries(mapping, new Set());
  return targets.filter(({ id, tmdbId }) => starts.get(tmdbId) === id);
}
// Keep a seasonal correction across restarts without marking it as a new archive draw.
export function pruneArchiveTargets(mapping: ReadonlyMap<number, TvMapping>) {
  const targets = archiveTargets();
  const valid = verifiedArchive(targets, mapping);
  if (valid.length !== targets.length) write(archiveKey, JSON.stringify(valid));
}
export function overlappingArchive(previous: string | undefined) {
  return archivePublicationId() === previous ? [] : archiveTargets();
}
export function rememberArchive(cards: z.infer<typeof archiveCards>) {
  write("discover/archive-publication", randomUUID());
  write(archiveKey, JSON.stringify(archiveCards.parse(cards)));
}
function actionTarget(id: number): z.infer<typeof pointer> | undefined {
  const mapping = latestVerifiedIdMap();
  const verified = mapping?.get(id);
  const current = read("discover/anime/" + String(id));
  if (current) {
    const seasonal = pointer.parse(JSON.parse(current));
    if (
      !mapping ||
      (!verified
        ? seasonal.localMatch
        : seasonal.tmdbId === verified.tmdbId &&
          (seasonal.coordinates === undefined ||
            matchesCoordinates(seasonal.coordinates, verified)))
    )
      return seasonal;
  }
  // An independent archive draw can publish a corrected pair before the next season refresh.
  const targets = archiveTargets();
  return (mapping ? verifiedArchive(targets, mapping) : targets).find((c) => c.id === id);
}

export function dismissedIds() {
  return new Set(
    getDatabase()
      .select({ key: kv.key })
      .from(kv)
      .where(like(kv.key, "discover/dismiss/%"))
      .all()
      .map((r) => Number(r.key.split("/").at(-1))),
  );
}

// The verified map is replaced at refresh. Reuse its expansion across resumes,
// but check the current SQLite IDs on every read, including other devices' writes.
const aliases = new WeakMap<
  ReadonlyMap<number, TvMapping>,
  { direct: Set<number>; hidden: Set<number> }
>();
export function dismissedReleases(): ReadonlySet<number> {
  const direct = dismissedIds();
  const mapping = latestVerifiedIdMap();
  if (!mapping || !direct.size) return direct;
  const prior = aliases.get(mapping);
  if (prior?.direct.size === direct.size && [...direct].every((id) => prior.direct.has(id)))
    return prior.hidden;
  const hidden = hiddenPicks(mapping, direct);
  aliases.set(mapping, { direct, hidden });
  return hidden;
}

type OnDismissed = (animeId: number, tmdbId: number, expected: string | null) => void;

function record(
  kind: "add" | "dismiss",
  tmdbId: number,
  animeId: number,
  expected?: string | null,
  onDismissed?: OnDismissed,
) {
  z.int().positive().parse(animeId);
  z.int().positive().parse(tmdbId);
  const id = kind === "dismiss" ? animeId : tmdbId;
  getDatabase().transaction(
    () => {
      const key = "discover/" + kind + "/" + String(id);
      const prior = read(key);
      if (prior && kind === "dismiss") return;
      const pick = actionTarget(animeId);
      if (pick?.tmdbId !== tmdbId)
        throw new Error("This pick has changed. Reload Discover and try again.");
      if (kind === "add" && pick.parentId) {
        const parent = getDatabase()
          .select({ status: shows.manualStatus })
          .from(shows)
          .where(eq(shows.tmdbId, pick.parentId))
          .get();
        if (!parent || parent.status === "dropped")
          throw new Error("This sequel has changed. Reload Discover and try again.");
      }
      if (prior || (kind === "dismiss" && dismissedReleases().has(animeId))) return;
      const now = Date.now();
      saveProfile(
        [
          {
            key,
            features: pick.features,
            at: now,
            weight: kind === "add" ? 1 : -2,
          },
        ],
        now,
      );
      write(key, String(now));
      if (kind === "dismiss") {
        recordReaction(tmdbId, { kind: "dismissed", at: now }, expected);
        onDismissed?.(animeId, tmdbId, expected ?? null);
      }
    },
    { behavior: "immediate" },
  );
}
export function dismissPick(
  animeId: number,
  tmdbId: number,
  expected?: string | null,
  onDismissed?: OnDismissed,
) {
  record("dismiss", tmdbId, animeId, expected, onDismissed);
}
export function recordPickAdded(tmdbId: number, animeId: number) {
  record("add", tmdbId, animeId);
}
