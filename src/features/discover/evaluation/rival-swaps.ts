import type { RankingInput } from "../../../integrations/anthropic/client";
import { selectSeason } from "../season-selection";
import { comparisonBallots } from "./inputs";
import { countCatalogs, restoreOrder, signedOrder } from "./order-ballots";
import { poolScreen } from "./pool-screen";
import { localList, metrics } from "./replay";
import { digest, prepare, type Snapshot } from "./snapshot";

function counts() {
  return { first: 0, visible: 0 };
}

function method() {
  return { rotation: counts(), swap: counts(), changedSets: 0, changedOrder: 0 };
}

function record(totals: ReturnType<typeof counts>, ids: number[], target: number) {
  const rank = ids.indexOf(target) + 1;
  if (rank === 1) totals.first++;
  if (rank) totals.visible++;
  return rank;
}

function orders(input: RankingInput, map: number[]) {
  const candidates = map.map((original, i) => {
    const candidate = input.candidates[original];
    if (!candidate) throw Error("Missing original candidate");
    return { ...candidate, slot: i + 1, original };
  });
  const positive = input.preferences.filter(([, weight]) => weight > 0);
  // The score sort is stable. Change only the tie order, keeping the displayed slot IDs.
  const canonical = candidates.toSorted((a, b) => a.original - b.original);
  return {
    signed: restoreOrder(map, signedOrder({ ...input, candidates })),
    positiveOnly: restoreOrder(map, signedOrder({ preferences: positive, candidates })),
    canonical: restoreOrder(map, signedOrder({ ...input, candidates: canonical })),
  };
}

// Cache only the final six for identical restored orders within one case.
function picker({ eligible, weights }: ReturnType<typeof prepare>) {
  const cache = new Map<string, number[]>();
  return async (order: number[]) => {
    const key = order.join();
    const cached = cache.get(key);
    if (cached) return cached;
    const selection = await selectSeason(eligible, weights, () => Promise.resolve(order));
    if (selection.ranking !== "claude" || selection.picks.length !== 6)
      throw Error("Offline order did not produce six ranked picks");
    const ids = selection.picks.map((pick) => pick.id);
    cache.set(key, ids);
    return ids;
  };
}

async function compareCase(
  snapshot: Snapshot,
  input: RankingInput,
  target: number,
  methods: Record<keyof ReturnType<typeof orders>, ReturnType<typeof method>>,
  local: ReturnType<typeof counts> & { checks: number; changedOrder: number },
) {
  const prepared = prepare(snapshot);
  const { slots, eligible } = prepared;
  const start = slots.indexOf(target);
  if (start < 0 || eligible.length !== slots.length || snapshot.stale.length)
    throw Error("Expected a full, current shortlist including the target");
  const pick = picker(prepared);
  const baseline = await localList(snapshot, prepared);
  const byId = new Map(eligible.map((row) => [row.id, row]));
  const positions = slots.map((_, index) => index);

  async function present(map: number[]) {
    const rows = map.map((index) => {
      const id = slots[index];
      const row = id === undefined ? undefined : byId.get(id);
      if (!row) throw Error("Unknown shortlist slot");
      return row;
    });
    const fallback = await localList(snapshot, { ...prepared, eligible: rows });
    local.checks++;
    if (fallback.join() !== baseline.join()) local.changedOrder++;
    return orders(input, map);
  }

  for (const position of positions) {
    if (position === start) continue;
    // Both ballots put the same target in the same new position.
    const rotation = await present(
      positions.map((i) => (i + slots.length + start - position) % slots.length),
    );
    const swap = positions.slice();
    swap[position] = start;
    swap[start] = position;
    const direct = await present(swap);
    for (const name of ["signed", "positiveOnly", "canonical"] as const) {
      const totals = methods[name];
      const a = await pick(rotation[name]);
      const b = await pick(direct[name]);
      record(totals.rotation, a, target);
      record(totals.swap, b, target);
      if (a.some((id) => !b.includes(id))) totals.changedSets++;
      if (a.some((id, i) => b[i] !== id)) totals.changedOrder++;
    }
  }
  return record(local, baseline, target);
}

// Fictional labels only. Multiple placements of one target are dependent comparisons.
export async function rivalSwaps() {
  const { manifest, references } = poolScreen();
  const ballots = await comparisonBallots(manifest);
  const cases = new Set(ballots.map(({ input }) => digest(input))).size;
  if (cases !== manifest.cases.length) throw Error("Expected distinct ballots for all cases");
  const local = { ...counts(), checks: 0, changedOrder: 0 };
  const methods = { signed: method(), positiveOnly: method(), canonical: method() };
  const ranks: number[][] = [];
  for (const { index, input } of ballots) {
    const snapshot = manifest.cases[index];
    const reference = references[index];
    if (!snapshot || reference?.caseId !== snapshot.caseId)
      throw Error("Missing matching fictional reference");
    ranks.push([await compareCase(snapshot, input, reference.target, methods, local)]);
  }
  return {
    sha256: manifest.sha256,
    cases,
    catalogs: countCatalogs(ballots.map(({ input }) => input)),
    comparisons: local.checks / 2,
    local: { ...local, mrr: metrics(ranks).mrr },
    ...methods,
  };
}
