import { selectSeason } from "../season-selection";
import { countCatalogs, restoreOrder, signedOrder } from "./order-ballots";
import type { OrderCalls } from "./order-recording";
import { poolScreen } from "./pool-screen";
import { localList } from "./replay";
import { prepare, type Snapshot } from "./snapshot";

const listSize = 6;

function counts() {
  return {
    leaderChanges: 0,
    membershipChanges: 0,
    sameSetReordered: 0,
    sameOrder: 0,
    sharedTitles: 0,
  };
}

function group() {
  return {
    pairs: 0,
    local: counts(),
    signed: counts(),
    canonical: counts(),
    deployed: counts(),
    adaptive: counts(),
  };
}

function compare(totals: ReturnType<typeof group>, a: Lists, b: Lists) {
  totals.pairs++;
  for (const name of ["local", "signed", "canonical", "deployed", "adaptive"] as const) {
    const left = a[name],
      right = b[name];
    const result = totals[name];
    const shared = left.filter((id) => right.includes(id)).length;
    result.sharedTitles += shared;
    if (left[0] !== right[0]) result.leaderChanges++;
    if (shared < listSize) result.membershipChanges++;
    else if (left.some((id, i) => id !== right[i])) result.sameSetReordered++;
    else result.sameOrder++;
  }
}

type Lists = Awaited<ReturnType<typeof caseLists>>[number];

async function caseLists(snapshot: Snapshot, calls: OrderCalls) {
  const prepared = prepare(snapshot);
  const { eligible, weights } = prepared;
  const local = await localList(snapshot, prepared);
  if (snapshot.stale.length || local.length !== listSize) throw Error("Expected six current picks");
  async function pick(draw: OrderCalls[number]["draw"]) {
    const result = await selectSeason(eligible, weights, () =>
      Promise.resolve("order" in draw ? draw.order : null),
    );
    const ids = result.picks.map(({ id }) => id);
    const used = result.ranking === "claude";
    if (ids.length !== listSize) throw Error("Incomplete position list");
    if (!used && ids.some((id, i) => id !== local[i])) throw Error("Local fallback diverged");
    return { ids, used };
  }

  async function position(name: OrderCalls[number]["name"]) {
    const first = calls.find((c) => c.name === name && c.policy === "deployed");
    const second = calls.find((c) => c.name === name && c.policy === "adaptive");
    if (!first || !second) throw Error("Unpaired order study position");
    // Recorded draws have already been restored by checkOrderRecording.
    const deployed = await pick(first.draw);
    const adaptive = await pick(second.draw);
    const { map, ballot } = first;
    const signed = await pick({ order: restoreOrder(map, signedOrder(ballot)) });
    // Change just the tie order. Keep rotated slot IDs until the ranking is restored.
    const candidates = ballot.candidates
      .map((candidate, i) => {
        const original = map[i];
        if (original === undefined) throw Error("Missing original slot");
        return { ...candidate, original };
      })
      .sort((a, b) => a.original - b.original);
    const canonical = await pick({
      order: restoreOrder(map, signedOrder({ ...ballot, candidates })),
    });
    if (!signed.used || !canonical.used) throw Error("Signed control fell back");
    return {
      local,
      signed: signed.ids,
      canonical: canonical.ids,
      deployed: deployed.ids,
      adaptive: adaptive.ids,
      bothUsed: deployed.used && adaptive.used,
    };
  }
  return Promise.all([position("early"), position("middle"), position("late")] as const);
}

export async function orderStability(calls: OrderCalls) {
  const { manifest } = poolScreen();
  const all = group(),
    common = group();
  for (const [index, snapshot] of manifest.cases.entries()) {
    const [early, middle, late] = await caseLists(
      snapshot,
      calls.filter((c) => c.index === index),
    );
    for (const [a, b] of [
      [early, middle],
      [early, late],
      [middle, late],
    ] as const) {
      compare(all, a, b);
      if (a.bothUsed && b.bothUsed) compare(common, a, b);
    }
  }
  return {
    apiCalls: 0,
    costUsd: 0,
    scope: "fictional",
    verdict: "inconclusive",
    cases: manifest.cases.length,
    catalogs: countCatalogs(calls.map(({ ballot }) => ballot)),
    listSize,
    all,
    common,
  };
}
