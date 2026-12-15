import { selectSeason } from "../season-selection";
import { restoreOrder, signedOrder, countCatalogs } from "./order-ballots";
import type { TradeoffCalls } from "./order-recording";
import { localList } from "./replay";
import { prepare } from "./snapshot";
import { tradeoffScreen } from "./tradeoff-screen";
import { tradeoffJudgments } from "./tradeoff-judgments";

type Call = TradeoffCalls[number];
type Reference = ReturnType<typeof tradeoffScreen>["references"][number];
type Policy = "local" | "signed" | "canonical" | "deployed" | "adaptive";

async function catalog(index: number, calls: TradeoffCalls) {
  const { manifest, references } = tradeoffScreen();
  const snapshot = manifest.cases[index],
    reference = references[index],
    slots = manifest.slots[index];
  if (!snapshot || !reference || !slots || calls.length !== 8)
    throw Error("Incomplete tradeoff catalog");
  const prepared = prepare(snapshot);
  const local = await localList(snapshot, prepared);
  const judges = tradeoffJudgments(index, slots);
  async function select(order?: number[]) {
    const result = await selectSeason(prepared.eligible, prepared.weights, () =>
      Promise.resolve(order ?? null),
    );
    const ids = result.picks.map((p) => p.id);
    const used = result.ranking === "claude";
    if (
      new Set(ids).size !== 6 ||
      ids.length !== 6 ||
      (!used && ids.some((id, i) => local[i] !== id))
    )
      throw Error("Invalid tradeoff fallback");
    return { ids, used };
  }
  async function position(name: Call["name"], repeat: number) {
    function step(policy: Call["policy"]) {
      const found = calls.find(
        (c) => c.name === name && c.repeat === repeat && c.policy === policy,
      );
      if (!found) throw Error("Missing tradeoff pair");
      return found;
    }
    const first = step("deployed"),
      second = step("adaptive");
    const model = (call: Call) => select("order" in call.draw ? call.draw.order : undefined);
    const deployed = await model(first),
      adaptive = await model(second);
    const { ballot, map } = first;
    const signed = await select(restoreOrder(map, signedOrder(ballot)));
    const original = map.map((_, i) => {
      const candidate = ballot.candidates[map.indexOf(i)];
      if (!candidate) throw Error("Invalid original candidate");
      return candidate;
    });
    const canonical = await select(
      restoreOrder(map, signedOrder({ ...ballot, candidates: original })),
    );
    if (!signed.used || !canonical.used) throw Error("Signed control unavailable");
    return {
      local,
      signed: signed.ids,
      canonical: canonical.ids,
      deployed: deployed.ids,
      adaptive: adaptive.ids,
      common: deployed.used && adaptive.used,
    };
  }
  const positions = await Promise.all([
    position("original", 0),
    position("swapped", 0),
    position("original", 1),
    position("swapped", 1),
  ] as const);
  return { positions, judges, reference };
}
type Catalog = Awaited<ReturnType<typeof catalog>>;
type Selection = Catalog["positions"][number];

function compare() {
  return {
    pairs: 0,
    leaderChanges: 0,
    membershipChanges: 0,
    sameSetReordered: 0,
    sameOrder: 0,
    sharedTitles: 0,
  };
}
function record(result: ReturnType<typeof compare>, left: number[], right: number[]) {
  const shared = left.filter((id) => right.includes(id)).length;
  result.pairs++;
  result.sharedTitles += shared;
  if (left[0] !== right[0]) result.leaderChanges++;
  if (shared < 6) result.membershipChanges++;
  else if (left.some((id, i) => id !== right[i])) result.sameSetReordered++;
  else result.sameOrder++;
}
function preference(ids: number[], ref: Reference) {
  const clean = ids.indexOf(ref.clean),
    conflict = ids.indexOf(ref.conflict);
  if (clean < 0 && conflict < 0) return "neither";
  return conflict < 0 || (clean >= 0 && clean < conflict) ? "clean" : "conflict";
}
function summarize(catalogs: Catalog[], policy: Policy, matched: boolean) {
  const totals = {
    lists: 0,
    clean: 0,
    conflict: 0,
    neither: 0,
    leaderVotes: 0,
    sharedWithJudges: 0,
    swaps: compare(),
    repeats: compare(),
  };
  const include = (s: Selection) => !matched || s.common;
  function pair(kind: "swaps" | "repeats", left: Selection, right: Selection) {
    if (include(left) && include(right)) record(totals[kind], left[policy], right[policy]);
  }
  for (const { positions, judges, reference } of catalogs) {
    for (const position of positions.filter(include)) {
      const ids = position[policy];
      totals.lists++;
      totals[preference(ids, reference)]++;
      for (const review of judges) {
        if (ids[0] === review[0]) totals.leaderVotes++;
        totals.sharedWithJudges += review.slice(0, 6).filter((id) => ids.includes(id)).length;
      }
    }
    const [a, b, c, d] = positions;
    pair("swaps", a, b);
    pair("swaps", c, d);
    pair("repeats", a, c);
    pair("repeats", b, d);
  }
  return totals;
}

export async function tradeoffResults(calls: TradeoffCalls) {
  const count = tradeoffScreen().references.length;
  if (calls.length !== count * 8 || countCatalogs(calls.map((c) => c.ballot)) !== count)
    throw Error("Unexpected tradeoff capture");
  const rows = await Promise.all(
    Array.from({ length: count }, (_, index) =>
      catalog(
        index,
        calls.filter((c) => c.index === index),
      ),
    ),
  );
  const group = (policy: Policy) => ({
    all: summarize(rows, policy, false),
    common: summarize(rows, policy, true),
  });
  const sameLeader = rows.filter(({ judges: [a, b] }) => a[0] === b[0]).length;
  return {
    scope: "fictional",
    verdict: "inconclusive",
    apiCalls: 0,
    costUsd: 0,
    catalogs: count,
    judges: { sameLeader },
    local: group("local"),
    signed: group("signed"),
    canonical: group("canonical"),
    deployed: group("deployed"),
    adaptive: group("adaptive"),
  };
}
