import { z } from "zod";
import type { seasonSpread } from "../../research/exposure-event";
import { seasonLimit, spreadSize, themes } from "../themes";
import type { DiscoverCard } from "../types";

export type Card = Pick<DiscoverCard, "id" | "tmdbId"> &
  Partial<Pick<DiscoverCard, "wildcard" | "themes" | "localFill">>;

export function slots(cards: Card[], retainedOrder = false) {
  return cards.map(({ id, tmdbId, wildcard = false, localFill }) => ({
    animeId: id,
    tmdbId,
    wildcard,
    ...(retainedOrder && localFill && { localFill }),
  }));
}
const list = z.array(
  z.strictObject({
    animeId: z.int().positive(),
    tmdbId: z.int().positive(),
    wildcard: z.boolean(),
    localFill: z.literal(true).optional(),
  }),
);
export const sectionName = z.enum(["picks", "archive", "sequels", "upcoming"]);
export const published = z.strictObject({
  publication: z.uuid(),
  period: z.uuid(),
  ranking: z.enum(["local", "unavailable", "claude", "shorter", "archive"]),
  picks: list.max(seasonLimit),
  pickThemes: z
    .array(z.array(z.enum(themes)).max(themes.length))
    .max(seasonLimit)
    .optional(),
  archive: list.max(50),
  sequels: list,
  upcoming: list,
  seen: z.array(z.string()),
  prints: z.partialRecord(sectionName, z.hash("sha256")).default({}),
});

// Only the server knows the original order and the category memberships.
// Dismissals can move an eligible card earlier, never later, in its spread.
export function spreadContext(
  delivery: z.infer<typeof published>,
  section: z.infer<typeof sectionName>,
  requested: z.infer<typeof seasonSpread> | undefined,
  ids: number[],
  position = 1,
) {
  if (section !== "picks") {
    if (requested) throw Error("Unexpected seasonal spread");
    return {};
  }
  const spread = requested ?? { theme: "For You" as const, page: 1 };
  const eligible = delivery.picks.filter(
    (_, i) => spread.theme === "For You" || delivery.pickThemes?.[i]?.includes(spread.theme),
  );
  const offset = (spread.page - 1) * spreadSize;
  // A fully hidden spread disappears from the page count. Surviving pages
  // can shift together, but cannot borrow cards from a neighbor.
  const indexes = ids.map((id) => eligible.findIndex((c) => c.animeId === id));
  const start = Math.floor((indexes[0] ?? 0) / spreadSize) * spreadSize;
  if (
    (!ids.length && (offset > 0 || spread.theme !== "For You")) ||
    position + ids.length - 1 > spreadSize ||
    start < offset ||
    indexes.some((index, i) => index < start + position + i - 1 || index >= start + spreadSize)
  )
    throw Error("Card was not published at this position");
  return { spread };
}
