import { coordinates } from "./release";
import { createHash } from "node:crypto";
import { z } from "zod";
import { calendarSeasons } from "../../integrations/anilist/client";
import type { TvMapping } from "../../integrations/idmap/client";
import {
  decodeRanking,
  rankingApiVersion,
  rankingBody,
  type RankingInput,
} from "../../integrations/anthropic/client";

type Season = ReturnType<typeof calendarSeasons>[0];

function hash(data: object) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

export function rankingIdentity(
  input: RankingInput,
  ids: readonly number[],
  mapping?: ReadonlyMap<number, TvMapping>,
  season: Season = calendarSeasons(new Date())[0],
) {
  const slots = ids.map((id) => {
    const link = mapping?.get(id);
    if (mapping && !link) throw Error("Missing ranked release");
    // Never group aliases, different episode starts or corrected TV mappings by title.
    return hash([season.year, season.name, id, coordinates(link)]);
  });
  if (new Set(slots).size !== slots.length || slots.length !== input.candidates.length)
    throw Error("Invalid ranking identities");
  return { slots, fingerprint: hash([rankingApiVersion, rankingBody(input), slots]) };
}

export type RankingIdentity = ReturnType<typeof rankingIdentity>;

// Keep the strict legacy attempt readable on rollback. Bind the second row to
// both the exact persisted result and the ordered release identities.
const identityRecord = z.strictObject({
  proof: z.hash("sha256"),
  slots: z.array(z.hash("sha256")).min(2).max(30),
});

export function encodeIdentities(receipt: string, slots: string[]) {
  return JSON.stringify({ proof: hash([receipt, slots]), slots });
}

export function reuseOrder(
  prior: { started: number; fingerprint: string; order?: number[] | null | undefined },
  receipt: string,
  current: RankingIdentity,
  readIdentities: () => string | undefined,
) {
  if (!prior.order) return prior.fingerprint === current.fingerprint ? null : ("local" as const);
  // A pre-upgrade receipt reserves its hour but cannot prove the TV release behind each slot.
  const value = readIdentities();
  if (!value) return "local" as const;
  const { proof, slots } = identityRecord.parse(JSON.parse(value));
  if (proof !== hash([receipt, slots]) || new Set(slots).size !== slots.length)
    return "local" as const;
  const ranked = decodeRanking(JSON.stringify({ order: prior.order }), slots.length);
  const retained: number[] = [];
  for (const old of ranked) {
    const identity = slots[old - 1];
    if (!identity) throw Error("Missing previous release");
    const index = current.slots.indexOf(identity);
    if (index >= 0) retained.push(index + 1);
  }
  // A singleton carries no relative preference. New titles keep local shortlist order.
  if (retained.length < 2) return "local" as const;
  // Keep new local fillers distinct through diversity filtering and publication.
  return retained.length === current.slots.length ? retained : { retained };
}
