import { z } from "zod";
import {
  archiveLimit,
  exposureCard,
  publishedSeason,
  type seasonSpread,
} from "../../research/exposure-event";
import { categoryLimit, categoryTarget, seasonLimit, spreadSize, themes } from "../themes";
import type { DiscoverCard } from "../types";

export type Card = Pick<DiscoverCard, "id" | "tmdbId"> &
  Partial<Pick<DiscoverCard, "wildcard" | "themes" | "localFill" | "categoryEligible">>;

export function slots(cards: Card[], retainedOrder = false) {
  return cards.map(({ id, tmdbId, wildcard = false, localFill }) => ({
    animeId: id,
    tmdbId,
    wildcard,
    ...(retainedOrder && localFill && { localFill }),
  }));
}
const list = z.array(exposureCard);
export const sectionName = z.enum(["picks", "archive", "sequels", "upcoming"]);
const memberships = z.array(z.array(z.enum(themes)).max(themes.length));
export const published = z.strictObject({
  publication: z.uuid(),
  period: z.uuid(),
  ranking: z.enum(["local", "unavailable", "claude", "shorter", "archive"]),
  picks: publishedSeason,
  pickThemes: memberships.max(seasonLimit + categoryLimit).optional(),
  archiveThemes: memberships.max(archiveLimit).optional(),
  archive: list.max(archiveLimit),
  sequels: list,
  upcoming: list,
  seen: z.array(z.string()),
  prints: z
    .partialRecord(sectionName.or(z.literal("archiveCategory")), z.hash("sha256"))
    .default({}),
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
  if (section !== "picks" && !(section === "archive" && requested)) {
    if (requested) throw Error("Unexpected seasonal spread");
    return {};
  }
  const spread = requested ?? { theme: "For You" as const, page: 1 };
  const archive = section === "archive";
  const eligible = archive
    ? delivery.archive.filter((_, i) => delivery.archiveThemes?.[i]?.includes(spread.theme))
    : delivery.picks.filter((card, i) =>
        spread.theme === "For You"
          ? !card.categoryOnly
          : delivery.pickThemes?.[i]?.includes(spread.theme),
      );
  const offset = (spread.page - 1) * spreadSize;
  // A fully hidden spread disappears from the page count. Surviving pages
  // can shift together, but cannot borrow cards from a neighbor.
  const indexes = ids.map((id) => eligible.findIndex((c) => c.animeId === id));
  // A remaining card from any spread can be joined by a category fill.
  // Archive positions count only the archive subset, after seasonal picks.
  if (archive || indexes.some((i) => eligible[i]?.categoryOnly)) {
    if (
      spread.theme === "For You" ||
      spread.page !== 1 ||
      position + ids.length - 1 > categoryTarget ||
      indexes.some((index, i) => index < position + i - 1)
    )
      throw Error("Invalid published category position");
    return { spread };
  }
  const start = Math.floor((indexes[0] ?? 0) / spreadSize) * spreadSize;
  if (
    (!ids.length && offset > 0) ||
    position + ids.length - 1 > spreadSize ||
    start < offset ||
    indexes.some((index, i) => index < start + position + i - 1 || index >= start + spreadSize)
  )
    throw Error("Card was not published at this position");
  return { spread };
}
