import { choosePicks } from "../../domain/recommend/rank";
import type { Profile } from "../../domain/taste/profile";
import { ballot } from "../discover/season-selection";
import { pilotKey } from "../discover/evaluation/pilot-key";
import { projectEdition } from "../discover/evaluation/project-edition";
import { publicationSignature } from "../discover/evaluation/publication-signature";
import { selectionOrders } from "../discover/evaluation/simultaneous-selection";
import { digest, freeze, selectionInputs } from "../discover/evaluation/snapshot";
import type { Publication } from "./ranking.server";
import type { ReplayEvent } from "./replay-event";

type Cutoff = Omit<Publication, "stale" | "publishedAt" | "result">;
type Finalize = (publication: Pick<Publication, "stale" | "publishedAt">) => ReplayEvent;

// Rebuild the ballot outside the writer transaction. Surface any failure inside
// record's savepoint only if this same interval still owns the publication.
export function prepareReplay(p: Cutoff, profile: Profile): Finalize {
  try {
    return reconstruct(p, profile);
  } catch (error) {
    return () => {
      throw error;
    };
  }
}

function reconstruct(p: Cutoff, profile: Profile): Finalize {
  const { request, local } = p.trace;
  const ids = new Set(p.catalog.map((c) => c.id));
  if (!request || !local || ids.size !== p.catalog.length || ids.size > 500)
    throw Error("Incomplete replay catalog");
  const mapping: [number, number][] = [];
  const library: number[] = [];
  const dismissed = new Set<number>();
  for (const { id } of p.current) {
    if (p.dismissed.has(id)) dismissed.add(id);
    const link = p.mapping.get(id);
    if (!link) continue;
    mapping.push([id, link.tmdbId]);
    if (p.library.has(link.tmdbId)) library.push(link.tmdbId);
  }
  const projected = projectEdition({
    ...p,
    catalog: p.current,
    publishedAt: p.cutoff,
    stale: [],
    profile,
    library: [...new Set(library)],
    dismissed,
  });
  const saved = freeze([projected]);
  const [snapshot] = saved.cases;
  const [slots] = saved.slots;
  if (!snapshot || !slots) throw Error("Missing replay ballot");
  const prepared = { ...selectionInputs(snapshot), slots };
  const byId = new Map(prepared.eligible.map((row) => [row.id, row]));
  const ordered = prepared.slots.flatMap((id) => byId.get(id) ?? []);
  const rebuilt = ballot(ordered, prepared.weights);
  const input = digest(request.input);
  if (
    input !== digest(rebuilt) ||
    digest(request.slots) !== digest(prepared.slots) ||
    digest(local) !== digest(choosePicks(prepared.eligible, prepared.weights).map((c) => c.id)) ||
    digest(p.pool.map((c) => c.id)) !== digest(prepared.eligible.map((c) => c.id))
  )
    throw Error("Ranking cannot be reproduced");
  const edition = pilotKey(snapshot, request.slots, request.input);
  const orders = selectionOrders(prepared);
  return ({ stale, publishedAt }) => {
    const final = { ...snapshot, stale, publishedAt };
    return {
      kind: "replay",
      issue: p.issue,
      edition,
      mapping,
      snapshot: final,
      local,
      slots: request.slots,
      input,
      signature: publicationSignature(edition, final, request.input, prepared, orders),
    };
  };
}
