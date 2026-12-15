import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { z } from "zod";
import { runOrderPilot } from "../../../../scripts/order-pilot";
import { verifyOrderPilot, verifyOrderStability } from "../../../../scripts/order-report";
import { countCatalogs } from "./order-ballots";
import { orderPlan } from "./order-plan";
import { checkOrderRecording, orderRecording } from "./order-recording";
import { digest } from "./snapshot";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "order-study-"));
  onTestFinished(() => {
    rmSync(root, { force: true, recursive: true });
  });
  const out = join(root, "study");
  const load = (name: string) => readFileSync(join(out, name + ".json"), "utf8");
  const save = (name: string, data: object) => {
    writeFileSync(join(out, name + ".json"), JSON.stringify(data));
  };
  const args = ["--order-pilot", "--out", out, "--max-usd", "0.10"];
  const sent: string[] = [];
  const sequence: string[] = [];
  let reserved = 0;
  function provider(fail = false, tokens = 2000): typeof fetch {
    return (url, init) => {
      if (z.string().parse(url).endsWith("/count_tokens"))
        return Promise.resolve(Response.json({ input_tokens: tokens }));
      expect(reserved).toBeGreaterThan(0);
      const request = z
        .object({
          messages: z.tuple([z.object({ content: z.string() })]),
          thinking: z.object({ type: z.string() }),
          model: z.string(),
        })
        .parse(JSON.parse(z.string().parse(init?.body)));
      const content = request.messages[0].content;
      const input = z
        .strictObject({
          preferences: z.array(z.tuple([z.string(), z.number()])),
          candidates: z.array(
            z.strictObject({
              slot: z.number(),
              traits: z.array(z.string()),
              quality: z.number(),
              recommended: z.boolean(),
            }),
          ),
        })
        .parse(JSON.parse(content));
      sequence.push(request.thinking.type);
      sent.push(content);
      if (fail && request.thinking.type === "adaptive")
        throw new DOMException("timed out", "TimeoutError");
      return Promise.resolve(
        Response.json({
          model: request.model,
          usage: { input_tokens: 1999, output_tokens: 100 },
          stop_reason: "end_turn",
          content: [
            { type: "text", text: JSON.stringify({ order: input.candidates.map((c) => c.slot) }) },
          ],
        }),
      );
    };
  }
  const run = (fail = false, tokens = 2000) =>
    runOrderPilot(args, "fictional", provider(fail, tokens), (_, amount) => {
      reserved = amount;
    });
  return { out, run, sent, sequence, load, save };
}

it("balances the schedule, binds a complete capture and recovers original identities before scoring", async () => {
  const { out, run, sent, sequence, load } = fixture();
  const summary = await run();
  expect(summary.attempts).toBe(72);
  expect(summary.chargedNanoUsd).toBe(72 * 249900);
  expect(new Set(sent).size).toBe(36);
  for (let i = 0; i < 72; i += 2) {
    expect(sent[i]).toBe(sent[i + 1]);
    expect(sequence.slice(i, i + 2)).toEqual(
      i % 4 === 0 ? ["disabled", "adaptive"] : ["adaptive", "disabled"],
    );
  }
  const saved = load("recording");
  expect(saved).not.toMatch(/Tag:|fictional|messages|claude-haiku/);
  const report = await verifyOrderPilot(out, summary.result);
  expect(report.apiCalls).toBe(0);
  expect(report.signed.topOne).toBe(1);
  expect(report.deployed.positions.early.rawFirst).toBe(0);
  expect(report.deployed.rows).toHaveLength(36);
  const sequences = new Map<string, number>();
  for (let i = 0; i < 36; i += 3) {
    const names = report.deployed.rows
      .slice(i, i + 3)
      .map((r) => r.position)
      .join();
    sequences.set(names, (sequences.get(names) ?? 0) + 1);
  }
  expect([...sequences.values()]).toEqual([2, 2, 2, 2, 2, 2]);
  for (const row of report.deployed.rows) {
    expect(row.raw).toBe(row.slot);
    expect(row.slot).toBe(
      row.position === "early"
        ? 2
        : row.position === "middle"
          ? Math.floor(row.size / 2) + 1
          : row.size - 1,
    );
  }
  await expect(verifyOrderPilot(out, "1".repeat(64))).rejects.toThrow();
  await expect(run()).rejects.toThrow();
  expect(sent).toHaveLength(72);
});

it("keeps original local picks and holds every timeout, including in deadline simulations", async () => {
  const { run, out } = fixture();
  const summary = await run(true);
  expect(summary.uncertain).toBe(36);
  expect(
    digest(
      z
        .record(z.string(), z.json())
        .parse(JSON.parse(readFileSync(join(out, "recording.json"), "utf8"))),
    ),
  ).toBe(summary.result);
  const report = await verifyOrderPilot(out, summary.result);
  expect(
    report.adaptive.rows.every(
      (r) => r.rank === r.local && r.raw === null && r.failure === "timeout",
    ),
  ).toBe(true);
  expect(report.adaptive.deadlines.map((d) => d.fallbacks)).toEqual([36, 36, 36]);
  expect(report.adaptive.validPairs).toBe(0);
});

it("rejects over-budget input before generation", async () => {
  const { run, sent } = fixture();
  await expect(run(false, 25000)).rejects.toThrow(/cap/);
  expect(sent).toHaveLength(0);
});

it("rejects substituted timings, partial runs, inconsistent spending and misplaced draws", async () => {
  const { run, out, load, save } = fixture();
  const summary = await run();
  const recording = orderRecording.parse(JSON.parse(load("recording")));
  expect(digest(recording)).toBe(summary.result);
  const first = recording.attempts[0];
  if (!first) throw Error("missing first call");
  first.ms += 5000;
  save("recording", recording);
  await expect(verifyOrderPilot(out, summary.result)).rejects.toThrow();
  first.ms -= 5000;
  // Simulate valid calls exactly on the deadline and just before it.
  const timed = {
    ...recording,
    attempts: recording.attempts.map((a, i) => ({
      ...a,
      ms: [1999, 2000, 3000, 4000][i % 4] ?? 0,
    })),
  };
  const resultHash = digest(timed);
  save("recording", timed);
  save("summary", { ...summary, result: resultHash });
  const replayed = await verifyOrderPilot(out, resultHash);
  expect(replayed.deployed.deadlines.map((d) => d.fallbacks)).toEqual([18, 18, 18]);
  expect(replayed.adaptive.deadlines.map((d) => d.fallbacks)).toEqual([36, 18, 0]);
  expect(replayed.adaptive.deadlines[0]?.displayed.mrr).toBe(replayed.local.mrr);
  await expect(verifyOrderPilot(out, summary.result)).rejects.toThrow();
  for (const attempts of [
    recording.attempts.slice(1),
    recording.attempts.toReversed(),
    // Two calls may have identical costs and output shapes. Check their
    // request identities even if all totals and permutations still fit.
    recording.attempts.with(0, { ...first, hash: "0".repeat(64) }),
    recording.attempts.with(0, { ...first, charged: first.charged + 1 }),
  ]) {
    const data = { ...recording, attempts };
    const result = digest(data);
    save("recording", data);
    save("summary", { ...summary, result });
    await expect(verifyOrderPilot(out, result)).rejects.toThrow();
  }
  save("recording", recording);
  save("summary", summary);
  const hold = z.record(z.string(), z.json()).parse(JSON.parse(load("reservation")));
  save("reservation", { ...hold, hash: "0".repeat(64) });
  await expect(verifyOrderPilot(out, summary.result)).rejects.toThrow();
  save("reservation", hold);
  await verifyOrderPilot(out, summary.result);
  writeFileSync(join(out, "partial.jsonl"), "{}");
  await expect(verifyOrderPilot(out, summary.result)).rejects.toThrow();
});
it("captures invalid replies and interrupted generation without retrying or releasing the hold", async () => {
  const { out, load } = fixture();
  const args = ["--order-pilot", "--out", out, "--max-usd", "0.10"];
  let generated = 0;
  let reserved = 0;
  const send: typeof fetch = (url) => {
    if (z.string().parse(url).endsWith("/count_tokens"))
      return Promise.resolve(Response.json({ input_tokens: 2000 }));
    expect(reserved).toBeGreaterThan(0);
    generated++;
    if (generated === 1)
      return Promise.resolve(
        Response.json({
          stop_reason: "max_tokens",
          model: "claude-haiku-5-5",
          usage: { input_tokens: 2000, output_tokens: 250 },
          content: [],
        }),
      );
    if (generated === 2) return Promise.resolve(Response.json({}));
    return Promise.resolve(new Response("", { status: 503 }));
  };
  await expect(
    runOrderPilot(args, "fictional", send, (_, n) => {
      reserved = n;
    }),
  ).rejects.toThrow(/503/);
  expect(generated).toBe(3);
  expect(() => load("summary")).toThrow();
  const entries = readFileSync(join(out, "partial.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => z.record(z.string(), z.json()).parse(JSON.parse(line)));
  expect(entries).toMatchObject([
    { truncated: true, uncertain: false, charged: 325000, draw: { failure: "invalid" } },
    { uncertain: true, charged: 1234000, draw: { failure: "invalid" } },
  ]);
  await expect(verifyOrderPilot(out, "0".repeat(64))).rejects.toThrow();
});

it("never generates when the cumulative ledger refuses a valid run", async () => {
  const { out } = fixture();
  let calls = 0;
  await expect(
    runOrderPilot(
      ["--order-pilot", "--out", out, "--max-usd", "0.10"],
      "fictional",
      (url) => {
        if (!z.string().parse(url).endsWith("/count_tokens")) calls++;
        return Promise.resolve(Response.json({ input_tokens: 2000 }));
      },
      () => {
        throw Error("No remaining allowance");
      },
    ),
  ).rejects.toThrow(/remaining/);
  expect(calls).toBe(0);
});
it("rejects prompt limits with no possible count, even after recomputing a timeout allowance", async () => {
  const { run, load } = fixture();
  await run(true);
  const recording = orderRecording.parse(JSON.parse(load("recording")));
  const plan = await orderPlan();
  expect(() => checkOrderRecording(plan, recording)).not.toThrow();
  const entry = recording.attempts.find((a) => a.uncertain);
  if (!entry) throw Error("Missing timeout");
  for (const limit of [64, 1345]) {
    entry.limit = limit;
    entry.charged = 100 * (limit + 5 * 2048);
    expect(() => checkOrderRecording(plan, recording)).toThrow();
  }
});

it("compares displayed sixes across every position pair after digest verification", async () => {
  const { out, run } = fixture();
  const { result } = await run();
  await expect(verifyOrderStability(out, "0".repeat(64))).rejects.toThrow(/receipt mismatch/);
  const stable = {
    leaderChanges: 0,
    membershipChanges: 0,
    sameSetReordered: 0,
    sameOrder: 36,
    sharedTitles: 216,
  };
  // Returning input order changes every leader, even with identical provider replies per position.
  const byPosition = {
    leaderChanges: 36,
    membershipChanges: 36,
    sameSetReordered: 0,
    sameOrder: 0,
    sharedTitles: 62,
  };
  const all = {
    pairs: 36,
    local: stable,
    signed: { ...byPosition, leaderChanges: 0, sharedTitles: 118 },
    canonical: stable,
    deployed: byPosition,
    adaptive: byPosition,
  };
  expect(await verifyOrderStability(out, result)).toEqual({
    apiCalls: 0,
    costUsd: 0,
    scope: "fictional",
    verdict: "inconclusive",
    cases: 12,
    catalogs: 8,
    listSize: 6,
    all,
    common: all,
  });
});

it("counts timeout fallbacks as local lists and omits them from comparisons of real orders", async () => {
  const { out, run } = fixture();
  const { result } = await run(true);
  const { all, common } = await verifyOrderStability(out, result);
  expect(all.adaptive).toEqual(all.local);
  expect(all.deployed.leaderChanges).toBe(36);
  expect(common.pairs).toBe(0);
  for (const method of ["local", "signed", "canonical", "deployed", "adaptive"] as const) {
    expect(common[method]).toEqual({
      leaderChanges: 0,
      membershipChanges: 0,
      sameSetReordered: 0,
      sameOrder: 0,
      sharedTitles: 0,
    });
  }
});

it("matches both positions in both policies and distinguishes reordering the same six", async () => {
  const { out, run, load, save } = fixture();
  const summary = await run();
  const recording = orderRecording.parse(JSON.parse(load("recording")));
  const plan = await orderPlan();
  const early = plan[0];
  if (!early) throw Error("Missing first rotation");
  for (const [i, step] of plan.entries()) {
    const attempt = recording.attempts[i];
    if (!attempt) throw Error("Missing synthetic draw");
    if (step.index === 0) {
      // Hold the original early order fixed, exchanging only the two leaders in the middle.
      const order = early.map.map((original) => step.map.indexOf(original) + 1);
      if (step.name === "middle") order.splice(0, 2, ...order.slice(0, 2).reverse());
      attempt.draw = { order };
    }
    // Lose two different positions in one case and a single position in another.
    if (
      (step.index === 1 && step.name === (step.policy === "deployed" ? "early" : "middle")) ||
      (step.index === 2 && step.policy === "adaptive" && step.name === "late")
    )
      attempt.draw = { failure: "invalid" };
  }
  const result = digest(recording);
  save("recording", recording);
  save("summary", { ...summary, result });
  const { all, common } = await verifyOrderStability(out, result);
  expect(all.pairs).toBe(36);
  expect(common.pairs).toBe(31);
  expect(common.deployed).toMatchObject({
    leaderChanges: 30,
    membershipChanges: 28,
    sameSetReordered: 2,
    sameOrder: 1,
  });
  expect(common.adaptive).toEqual(common.deployed);
  expect(common.signed.membershipChanges).toBe(31);
  expect(common.local.sharedTitles).toBe(186);
});

it("counts a catalog once across rotated evidence, preserving duplicate candidates and ratings", () => {
  const a = { slot: 1, quality: 80, traits: ["Tag: Lakes"], recommended: false };
  const b = { slot: 2, quality: 75, traits: ["Tag: Mist"], recommended: true };
  const ballot = { preferences: [], candidates: [a, b] };
  const rotation = {
    preferences: [],
    candidates: [
      { ...b, slot: 1 },
      { ...a, slot: 2 },
    ],
  };
  const changed = { preferences: [], candidates: [a, { ...b, quality: 80 }] };
  const extra = { preferences: [], candidates: [a, b, { ...b, slot: 3 }] };
  expect(countCatalogs([ballot, rotation, changed, extra])).toBe(3);
});
