import { restoreOrder, signedOrder } from "./order-ballots";
import type { OrderCalls } from "./order-recording";
import { poolScreen } from "./pool-screen";
import { metrics, rankPoints, replay } from "./replay";

type Arm = "deployed" | "adaptive" | "signed";
type Position = OrderCalls[number]["name"];

async function positions(calls: OrderCalls, arm: Arm) {
  const { manifest, labels, references } = poolScreen();
  const selections = labels.outcomes.map((_, index) => {
    const group = calls.filter(
      (c) => c.policy === (arm === "signed" ? "deployed" : arm) && c.index === index,
    );
    if (group.length !== 3) throw Error("Incomplete position group");
    return group.map((step) => ({
      step,
      draw:
        arm === "signed" ? { order: restoreOrder(step.map, signedOrder(step.ballot)) } : step.draw,
    }));
  });
  const outcomes = labels.outcomes.map((row, i) => ({
    ...row,
    draws: selections[i]?.map((s) => s.draw),
  }));
  const result = await replay(manifest, { ...labels, outcomes });
  return result.cases.flatMap((row, index) =>
    row.draws.map(({ rank, failure }, j) => {
      const chosen = selections[index]?.[j];
      const target = references[index]?.target;
      const slots = manifest.slots[index];
      if (!chosen || !target || !slots) throw Error("Missing reference");
      const { draw, step } = chosen;
      const original = slots.indexOf(target);
      const slot = step.map.indexOf(original) + 1;
      if (!slot) throw Error("Missing target");
      return {
        caseId: row.caseId,
        position: step.name,
        size: slots.length,
        slot,
        raw: "order" in draw ? draw.order.indexOf(original + 1) + 1 : null,
        rank,
        local: row.personalized,
        failure,
        ms: arm === "signed" ? 0 : step.ms,
      };
    }),
  );
}

type Rows = Awaited<ReturnType<typeof positions>>;
function policy(rows: Rows) {
  function group(name: Position) {
    const selected = rows.filter((row) => row.position === name);
    return {
      rawFirst: selected.filter((row) => row.raw === 1).length,
      valid: selected.filter((row) => !row.failure).length,
      displayed: metrics(selected.map((r) => [r.rank])),
    };
  }
  const pairs = rows
    .filter((r) => r.position === "early")
    .map((early) => {
      const late = rows.find((r) => r.position === "late" && r.caseId === early.caseId);
      if (!late) throw Error("Unpaired position");
      return { early, late, delta: rankPoints(early.rank) - rankPoints(late.rank) };
    });
  const deadlines = [2000, 3000, 4000].map((ms) => {
    const fallback = (r: Rows[number]) => !!r.failure || r.ms >= ms;
    return {
      ms,
      fallbacks: rows.filter(fallback).length,
      displayed: metrics(rows.map((r) => [fallback(r) ? r.local : r.rank])),
    };
  });
  return {
    positions: { early: group("early"), middle: group("middle"), late: group("late") },
    earlyMinusLateMRR: pairs.reduce((total, r) => total + r.delta, 0) / (60 * pairs.length),
    validPairs: pairs.filter((p) => !p.early.failure && !p.late.failure).length,
    displayed: metrics(rows.map((r) => [r.rank])),
    deadlines,
    rows,
  };
}

export async function orderResults(calls: OrderCalls) {
  const deployed = await positions(calls, "deployed");
  const adaptive = await positions(calls, "adaptive");
  const signed = await positions(calls, "signed");
  const local = metrics(deployed.filter((r) => r.position === "early").map((r) => [r.local]));
  return {
    apiCalls: 0,
    costUsd: 0,
    scope: "fictional",
    verdict: "inconclusive",
    catalogs: 8,
    local,
    signed: metrics(signed.map((r) => [r.rank])),
    deployed: policy(deployed),
    adaptive: policy(adaptive),
  };
}
