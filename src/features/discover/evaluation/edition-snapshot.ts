import type { Candidate } from "../../../domain/recommend/rank";
import type { RankingInput } from "../../../integrations/anthropic/client";
import { selectSeason } from "../season-selection";
import { readEventFamilies } from "./event-families";
import { pilotKey } from "./pilot-key";
import { publicationSignature } from "./publication-signature";
import { storePilot, withholdPilot } from "./pilot-store";
import type { Features } from "../../../domain/taste/profile";
import { digest, freeze, prepare } from "./snapshot";
import { projectEdition, type Publication } from "./project-edition";

// Use the actual selector without any transport. A floating point tie after Undo
// can change a slot or the final preference even if the weights are almost equal.
async function ballot(pool: Candidate[], weights: Features) {
  let request: { input: RankingInput; slots: readonly number[] } | undefined;
  const local = await selectSeason(pool, weights, (input, slots) => {
    request = { input, slots };
    return Promise.resolve("local");
  });
  return { request, picks: local.picks.map((c) => c.id) };
}

export async function captureEdition(
  directory: string,
  publication: Publication & { weights: Features },
  familiesPath?: string,
) {
  try {
    const live = await ballot(publication.pool, publication.weights);
    if (!live.request) return;
    const families = readEventFamilies(familiesPath, publication.profile.at, publication.mapping);
    const saved = freeze([projectEdition(publication, families)]);
    const first = saved.cases[0];
    if (!first) throw Error("Missing pilot case");
    const prepared = prepare(first);
    const replay = await ballot(prepared.eligible, prepared.weights);
    if (
      digest(live) !== digest(replay) ||
      digest(publication.pool.map((c) => c.id)) !== digest(prepared.eligible.map((c) => c.id))
    )
      throw Error("Cannot reproduce the ranking");
    const key = pilotKey(first, live.request.slots, live.request.input);
    // Include aliases removed when selecting one representative per series.
    const mappings = new Map<number, number>();
    for (const { id } of publication.catalog) {
      const mapping = publication.mapping.get(id);
      if (mapping) mappings.set(id, mapping.tmdbId);
    }
    storePilot(directory, {
      key,
      saved,
      mappings,
      ...(families && { familiesHash: families.hash }),
      signature: publicationSignature(key, first, live.request.input, prepared),
    });
  } catch {
    // Failure must never block browsing or log private evidence.
    try {
      withholdPilot(directory, publication.publishedAt);
    } catch {
      console.warn("Cannot record pilot interruption. Review the private export.");
    }
    console.warn("Discover pilot snapshot unavailable");
  }
}
