import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { runOrderPilot } from "../../../../scripts/order-pilot";
import { verifyTradeoffPilot } from "../../../../scripts/order-report";
import { comparisonBallots } from "./inputs";
import { orderPlan, orderReservation } from "./order-plan";
import { checkOrderRecording, tradeoffRecording } from "./order-recording";
import { digest } from "./snapshot";
import { tradeoffPlan } from "./tradeoff-plan";
import { tradeoffScreen } from "./tradeoff-screen";

it("balances presentation and first policy twice per catalog while changing only the contenders", async () => {
  const { manifest, references } = tradeoffScreen();
  const originals = await comparisonBallots(manifest);
  const plan = await tradeoffPlan();
  expect(plan).toHaveLength(64);
  expect(new Set(plan.map((step) => step.hash)).size).toBe(64);
  expect(new Set(plan.map((step) => digest(step.request))).size).toBe(32);
  for (const { input, index } of originals) {
    const reference = references[index];
    const slots = manifest.slots[index];
    if (!reference || !slots) throw Error("Missing reference");
    const clean = slots.indexOf(reference.clean);
    const conflict = slots.indexOf(reference.conflict);
    const steps = plan.filter((step) => step.index === index);
    expect(steps.map((step) => step.repeat)).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect(steps[0]?.name).not.toBe(steps[4]?.name);
    for (const name of ["original", "swapped"]) {
      const pairs = steps.filter((s) => s.name === name);
      expect(pairs).toHaveLength(4);
      const [a, b, c, d] = pairs;
      if (!a || !b || !c || !d) throw Error("Missing policy");
      expect(a.policy).not.toBe(b.policy);
      expect(a.policy).toBe(d.policy);
      expect(b.policy).toBe(c.policy);
      expect(a.request).toEqual(d.request);
      expect(b.request).toEqual(c.request);
      for (const step of pairs) {
        const map = slots.map((_, i) => i);
        if (name === "swapped") {
          map[clean] = conflict;
          map[conflict] = clean;
        }
        expect(step.map).toEqual(map);
        expect(step.ballot).toEqual({
          preferences: input.preferences,
          candidates: map.map((source, i) => ({ ...input.candidates[source], slot: i + 1 })),
        });
        expect(step.request.messages[0]?.content).toBe(JSON.stringify(step.ballot));
      }
    }
  }
  for (const repeat of [0, 1]) {
    const phase = plan.filter((step) => step.repeat === repeat);
    for (const name of ["original", "swapped"]) {
      expect(phase.filter((s, i) => i % 4 === 0 && s.name === name)).toHaveLength(4);
      expect(
        phase.filter((s, i) => i % 2 === 0 && s.name === name && s.policy === "deployed"),
      ).toHaveLength(4);
    }
  }
});

function fixture(tokens = 1000) {
  const root = mkdtempSync(join(tmpdir(), "tradeoff-pilot-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const out = join(root, "pilot");
  const args = ["--tradeoff-pilot", "--out", out, "--max-usd", "0.10"];
  const events: string[] = [];
  const send: typeof fetch = (url) => {
    if (typeof url !== "string") throw Error("Expected string endpoint");
    if (url.endsWith("/count_tokens")) {
      events.push("count");
      return Promise.resolve(Response.json({ input_tokens: tokens }));
    }
    events.push("generate");
    return Promise.resolve(
      Response.json({
        model: "claude-haiku-5-5",
        usage: { input_tokens: 900, output_tokens: 20 },
        stop_reason: "end_turn",
        content: [
          { type: "text", text: JSON.stringify({ order: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }) },
        ],
      }),
    );
  };
  const run = (command = args) =>
    runOrderPilot(command, "fictional", send, () => events.push("hold"));
  return { args, out, events, run };
}

it("preflights and reserves the full fixed run, then restores displayed slots exactly once", async () => {
  const { run, events, out } = fixture();
  const summary = await run();
  expect(events).toEqual([
    ...Array<string>(64).fill("count"),
    "hold",
    ...Array<string>(64).fill("generate"),
  ]);
  expect(summary).toMatchObject({ attempts: 64, chargedNanoUsd: 6_400_000, uncertain: 0 });
  const plan = await tradeoffPlan();
  const data = tradeoffRecording.parse(
    JSON.parse(readFileSync(join(out, "recording.json"), "utf8")),
  );
  const replay = checkOrderRecording(plan, data);
  expect(replay.summary).toEqual(summary);
  for (const step of replay.calls) expect(step.draw).toEqual({ order: step.map.map((i) => i + 1) });
  const report = await verifyTradeoffPilot(out, summary.result);
  expect(report.deployed.all.lists).toBe(32);
  expect(report.adaptive.all.lists).toBe(32);
  expect(report.costs[0]?.attempts).toBe(32);
  await expect(verifyTradeoffPilot(out, "0".repeat(64))).rejects.toThrow();
  writeFileSync(
    join(out, "reservation.json"),
    JSON.stringify({ ...replay.reservation, hash: "0".repeat(64) }),
  );
  await expect(verifyTradeoffPilot(out, summary.result)).rejects.toThrow();
  await expect(run()).rejects.toThrow();
  expect(events).toHaveLength(129);
});

it("rejects cross-study, partial and substituted repeat receipts even if response bodies match", async () => {
  const old = await orderPlan();
  expect(digest(old.map((step) => step.hash))).toBe(
    "a71275ad6fe3bd1da200772e7cd99274f1f6102540206991977db252cf0c3b52",
  );
  const plan = await tradeoffPlan();
  expect(digest(plan.map((step) => step.hash))).toBe(
    "bb08a92786bbf2ed13e9745ab01719f055997847f64dd2931c2e0d772d017d90",
  );
  const { run, out } = fixture();
  await run();
  const data = tradeoffRecording.parse(
    JSON.parse(readFileSync(join(out, "recording.json"), "utf8")),
  );
  const example = data.attempts[0];
  if (!example) throw Error("Missing synthetic call");
  const legacy = {
    id: data.id,
    attempts: old.map(({ hash, map }) => ({
      ...example,
      hash,
      draw: { order: map.map((_, i) => i + 1) },
    })),
  };
  expect(() => checkOrderRecording(old, legacy)).not.toThrow();
  expect(() => checkOrderRecording(old, data)).toThrow();
  expect(() => checkOrderRecording(plan, legacy)).toThrow();
  expect(() =>
    checkOrderRecording(plan, { ...legacy, attempts: legacy.attempts.slice(0, 64) }),
  ).toThrow(/Wrong order/);
  expect(() =>
    orderReservation([...old.slice(0, 8), ...plan], data.id, Array<number>(72).fill(1000)),
  ).toThrow(/Mixed/);
  expect(() => orderReservation(old.slice(0, 64), data.id, Array<number>(64).fill(1000))).toThrow();
  expect(() => checkOrderRecording(plan.slice(1), data)).toThrow();
  const first = plan[0];
  if (!first) throw Error("Missing first draw");
  const other = plan.findIndex(
    (s) =>
      s.index === first.index &&
      s.name === first.name &&
      s.policy === first.policy &&
      s.repeat !== first.repeat,
  );
  expect(other).toBeGreaterThan(0);
  const attempts = data.attempts;
  const copied = attempts[other];
  if (!copied) throw Error("Missing repeat");
  expect(() => checkOrderRecording(plan, { ...data, attempts: attempts.with(0, copied) })).toThrow(
    /Wrong order/,
  );
  expect(() => checkOrderRecording(plan, { ...data, attempts: attempts.slice(1) })).toThrow();
});

it("rejects cap changes, unapproved settings and excessive preflight before any generation", async () => {
  const { run, events, out, args } = fixture(25000);
  // Replay performs this check without the capture runner's second spending guard.
  const plan = await tradeoffPlan();
  expect(() => orderReservation(plan, "fictional", Array<number>(64).fill(26_250))).toThrow(/cap/);
  await expect(run(args.with(-1, "1.00"))).rejects.toThrow();
  await expect(run([...args, "--draws", "3"])).rejects.toThrow();
  expect(events).toHaveLength(0);
  await expect(run()).rejects.toThrow(/cap/);
  expect(events).toEqual(Array<string>(64).fill("count"));
  expect(existsSync(join(out, "reservation.json"))).toBe(false);
});
