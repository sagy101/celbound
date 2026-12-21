import { randomUUID } from "node:crypto";
import { getDatabase } from "../../db/client";
import { interval, researchGap } from "../research/store.server";
import { recordArchiveDetails } from "../research/providers.server";
import { registerIssue } from "./measurement/exposure";
import { watchCutoff } from "./watch-cutoff";
import { withContext } from "../../domain/taste/profile";
import { animeByIds, calendarSeasons } from "../../integrations/anilist/client";
import type { Anime } from "../../integrations/anilist/media";
import type { TvMapping } from "../../integrations/idmap/client";
import type { LibraryShow } from "../show/types";
import { watchProvenance } from "../show/watch-provenance";
import { fanGroups, creditFan } from "./fan-credits";
import { sourceLabels, labelCredit } from "./source-labels";
import { archivePage } from "./archive-page";
import { archiveIds, firstEntries } from "./archive-pool";
import { archiveSelection } from "./archive-selection";
import { publicCatalog } from "./catalog";
import { observations } from "./library-taste";
import {
  archivePublicationId,
  overlappingArchive,
  currentProfile,
  dismissedIds,
  rememberArchive,
} from "./state";
import type { DiscoverCard } from "./types";

// Count each watched series once, even if several seasons recommend the same title.
function relationships(
  library: LibraryShow[],
  mapping: Map<number, TvMapping>,
  seeds: Anime[],
  seasonal: Anime[],
) {
  const known = new Map(library.map((show) => [show.tmdbId, show]));
  const excluded = new Set(known.keys());
  const fans = fanGroups(known, mapping, seeds);
  function reserve(id: number) {
    const link = mapping.get(id);
    if (link) excluded.add(link.tmdbId);
  }
  for (const id of dismissedIds()) reserve(id);
  for (const seed of seeds) for (const id of seed.sequelIds) reserve(id);
  // A concurrent reader can be in a different quarter. Seasonal reservations
  // belong to this draw only. Both readers still share the latest exclusions.
  const unavailable = new Set(excluded);
  for (const anime of seasonal) reserve(anime.id);
  return {
    unavailable,
    excluded,
    fans,
    connections: new Map([...fans].map(([id, { shows }]) => [id, shows.size])),
  };
}

// This second read shares the seasonal and watched pages. Only the archive
// shortlist needs another catalog page. No model calls or seasonal publication.
export async function getArchive(observe?: (rows: Anime[]) => void): Promise<DiscoverCard[]> {
  const previous = archivePublicationId();
  const now = new Date();
  const [, current, next] = await publicCatalog(calendarSeasons(now));
  const seasonal = [...current, ...next];
  const atCutoff = watchCutoff();
  const { initial, requested } = await atCutoff(({ library, seeds, mapping }) => {
    const { excluded, connections } = relationships(library, mapping, seeds, seasonal);
    return {
      initial: mapping,
      requested: new Set(archiveIds(mapping, connections, excluded, now)),
    };
  });
  const rows = await animeByIds([...requested]);
  // Usually the same cached map. A refresh during either lookup can withdraw
  // an ID or change which release is safe to start at episode one.
  return atCutoff(({ library: fresh, seeds: active, mapping }) => {
    const latest = relationships(fresh, mapping, active, seasonal);
    const starts = firstEntries(mapping, latest.unavailable);
    const { eligible } = archivePage(rows, requested, now, (id) => {
      const tv = initial.get(id)?.tmdbId;
      return tv !== undefined && starts.get(tv) === id && !latest.excluded.has(tv);
    });
    const provenance = watchProvenance();
    const { events, context } = observations(fresh, active, mapping, provenance);
    const profile = currentProfile(events, Date.now(), new Set(events.map((e) => e.key)));
    const sources = new Map(
      [...latest.fans].map(([id, { first }]) => [id, { tmdbId: first.tmdbId, title: first.name }]),
    );
    const labels = sourceLabels(fresh);
    const cards = archiveSelection(eligible, mapping, sources, withContext(profile, context), {
      at: profile.at,
      providers: interval("providers"),
    }).map((card) =>
      labelCredit(creditFan(card, latest.fans.get(card.id), provenance.votes), labels),
    );
    const byId = new Map(eligible.map((a) => [a.id, a.features]));
    const targets = cards.map(({ id, tmdbId }) => ({ id, tmdbId, features: byId.get(id) ?? {} }));
    for (const target of overlappingArchive(previous)) {
      const { id, tmdbId } = target;
      if (starts.get(tmdbId) !== id) continue;
      if (!targets.some((item) => item.id === id)) targets.push(target);
    }
    rememberArchive(targets);
    if (observe) {
      const rowsById = new Map(eligible.map((row) => [row.id, row]));
      observe(cards.flatMap((card) => rowsById.get(card.id) ?? []));
    }
    return cards;
  });
}

// Bind evidence to this exact draw. Never serialize provider details on a card.
export async function publishArchive(): Promise<DiscoverCard[]> {
  const expected = interval("archive");
  const details = expected && interval("providers") === expected;
  let catalog: Anime[] = [];
  const cards = await getArchive(
    details
      ? (rows) => {
          catalog = rows;
        }
      : undefined,
  );
  if (expected) {
    try {
      const publication = randomUUID();
      const archiveIssue = registerIssue(getDatabase(), cards, "archive", Date.now(), {
        expected,
        publication,
      });
      if (archiveIssue) {
        if (details) recordArchiveDetails(publication, catalog, expected);
        const archiveInteractions = interval("interactions") === expected;
        return cards.map((card) => ({ ...card, archiveIssue, archiveInteractions }));
      }
    } catch {
      if (interval("archive") === expected) researchGap();
      console.warn("Discover measurement unavailable for this archive");
    }
  }
  return cards;
}
