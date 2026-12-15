import { z } from "zod";
import type { LibraryShow } from "../show/types";
import { withoutFanSource } from "./fan-credits";
import type { DiscoverCard } from "./types";

type Source = Pick<LibraryShow, "tmdbId" | "name" | "firstAirDate">;
type Label = NonNullable<DiscoverCard["source"]>;

const airDate = z.iso.date();

function normalized(name: string) {
  return name.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
}

export function sourceLabels(library: readonly Source[]) {
  const originals = new Set<string>();
  const duplicates = new Set<string>();
  for (const { name } of library) {
    const key = normalized(name);
    if (originals.has(key)) duplicates.add(key);
    originals.add(key);
  }

  const labels = new Map<number, Label>();
  const proposals = new Map<string, Label | null>();
  for (const { tmdbId, name, firstAirDate } of library) {
    const key = normalized(name);
    if (key && !duplicates.has(key)) {
      labels.set(tmdbId, { tmdbId, title: name });
      continue;
    }

    labels.set(tmdbId, { tmdbId, title: name, ambiguous: true });
    if (!key || /\(\d{4}\)$/.test(key)) continue;
    const date = airDate.safeParse(firstAirDate);
    if (!date.success || date.data.startsWith("0000")) continue;
    const title = `${name.trimEnd()} (${date.data.slice(0, 4)})`;
    const candidate = normalized(title);
    if (originals.has(candidate)) continue;
    // A repeated proposal cannot distinguish either edition, regardless of library order.
    proposals.set(candidate, proposals.has(candidate) ? null : { tmdbId, title });
  }
  for (const label of proposals.values()) {
    if (label) labels.set(label.tmdbId, label);
  }
  return labels;
}

export function labelCredit(card: DiscoverCard, labels: ReadonlyMap<number, Label>): DiscoverCard {
  if (!card.source) return card;
  const source = labels.get(card.source.tmdbId);
  if (!source) {
    // The fan source disappeared during ranking. Sequel parents are checked separately.
    return withoutFanSource(card);
  }
  const prefix =
    card.why === "Sequel to " + card.source.title ? "Sequel to " : "Recommended by fans of ";
  return { ...card, source, why: prefix + source.title };
}
