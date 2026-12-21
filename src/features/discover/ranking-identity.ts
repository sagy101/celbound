import { comparable, coordinates } from "./release";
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
  const legacySlots: string[] = [];
  const slots = ids.map((id) => {
    const link = mapping?.get(id);
    if (mapping && !link) throw Error("Missing ranked release");
    // Never group aliases, different episode starts or corrected TV mappings by title.
    const slot = (value: string | undefined) => hash([season.year, season.name, id, value]);
    const canonical = slot(comparable(link));
    legacySlots.push(link?.disputedStarts ? slot(coordinates(link)) : canonical);
    return canonical;
  });
  if (new Set(slots).size !== slots.length || slots.length !== input.candidates.length)
    throw Error("Invalid ranking identities");
  const body = rankingBody(input);
  const fingerprint = hash([rankingApiVersion, body, slots]);
  // Earlier releases used the provider's row order. Accept a proven legacy
  // match without conflating changed seasons, offsets or duplicate starts.
  const legacyFingerprint = legacySlots.some((id, i) => id !== slots[i])
    ? hash([rankingApiVersion, body, legacySlots])
    : fingerprint;
  return { slots, fingerprint, legacySlots, legacyFingerprint };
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
  order: number[],
  fingerprint: string,
  receipt: string,
  current: RankingIdentity,
  value: string,
) {
  const { proof, slots } = identityRecord.parse(JSON.parse(value));
  if (proof !== hash([receipt, slots]) || new Set(slots).size !== slots.length)
    return "local" as const;
  const ranked = decodeRanking(JSON.stringify({ order }), slots.length);
  const retained: number[] = [];
  for (const old of ranked) {
    const identity = slots[old - 1];
    if (!identity) throw Error("Missing previous release");
    const index = current.slots.findIndex(
      (id, i) => id === identity || current.legacySlots[i] === identity,
    );
    if (index >= 0) retained.push(index + 1);
  }
  // A singleton carries no relative preference. New titles keep local shortlist order.
  if (retained.length < 2) return "local" as const;
  // A changed ballot remains a fallback even if every title survived.
  const exact = fingerprint === current.fingerprint || fingerprint === current.legacyFingerprint;
  return exact && retained.length === current.slots.length ? retained : { retained };
}
