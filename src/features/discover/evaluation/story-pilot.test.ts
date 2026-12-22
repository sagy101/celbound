import { verifyStories } from "./story-results";
import { digest } from "./snapshot";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  linkSync,
  writeFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { z } from "zod";
import { runStoryPilot } from "../../../../scripts/paid-comparison";
import { requestFor } from "./budget";

const rubric = requestFor({ preferences: [], candidates: [] }, "rubric");
const message = z.object({
  system: z.literal(rubric.system),
  model: z.literal(rubric.model),
  thinking: z.object({ type: z.literal("disabled") }),
  messages: z.tuple([z.object({ content: z.string() })]),
});
const reply = {
  model: rubric.model,
  usage: { input_tokens: 500, output_tokens: 15 },
  stop_reason: "end_turn",
};
function answer(text: string) {
  return { ...reply, content: [{ type: "text", text }] };
}
const first = answer('{"order":[1,2]}');
const second = answer('{"order":[2,1]}');
const candidate = z.strictObject({
  slot: z.number(),
  premise: z.string().max(240).optional(),
  quality: z.literal(81),
  traits: z.tuple([z.literal("Genre: Mystery")]),
  recommended: z.literal(false),
});
const ballot = z.strictObject({
  preferences: z.tuple([z.tuple([z.literal("Genre: Mystery"), z.literal(1)])]),
  patterns: z.array(z.object({ pattern: z.string(), direction: z.string() })).optional(),
  candidates: z.tuple([candidate, candidate]),
});
type Ballot = z.infer<typeof ballot>;
function choose(input: Ballot, phrase: string) {
  return input.candidates[1].premise?.includes(phrase) ? second : first;
}

// The unrelated control also gets a stable choice, independent of its slot.
function followProfile(_: number, input: Ballot) {
  const preference = input.patterns?.find((p) => p.direction === "positive")?.pattern;
  if (!preference) return first;
  if (preference === "solo") return choose(input, "solitary");
  if (preference === "ensemble" && input.candidates.some((c) => c.premise?.includes("Four clerks")))
    return choose(input, "Four clerks");
  if (preference === "urgent pace") return choose(input, "one hour");
  return choose(input, "one tide");
}

function setup(count = 500, draw: (index: number, input: Ballot) => object = followProfile) {
  const root = mkdtempSync(join(tmpdir(), "story-private-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const out = join(root, "results");
  const read = (name: string) =>
    z
      .record(z.string(), z.json())
      .parse(JSON.parse(readFileSync(join(out, name + ".json"), "utf8")));
  const args = ["--stories-pilot", "--out", out, "--max-usd", "0.10"];
  const requests: string[] = [];
  const draws: string[] = [];
  const send = vi.fn<typeof fetch>((url, init) => {
    const body = message.parse(JSON.parse(z.string().parse(init?.body)));
    const content = body.messages[0].content;
    if (url === "https://api.anthropic.com/v1/messages/count_tokens") {
      requests.push(content);
      return Promise.resolve(Response.json({ input_tokens: count }));
    }
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(requests).toHaveLength(56);
    expect(read("reservation")).toMatchObject({
      attempts: 112,
      reservedNanoUsd: count === 7283 ? 99993600 : 20652800,
    });
    draws.push(content);
    return Promise.resolve(
      Response.json(draw(draws.length - 1, ballot.parse(JSON.parse(content)))),
    );
  });
  return { args, out, read, requests, draws, send };
}
it("preflights all four cells before drawing, repeats twice, reverses only slots and protects evidence", async () => {
  const { args, out, read, requests, draws, send } = setup();
  const before = Date.now();
  const report = await runStoryPilot(args, "fictional", send);
  expect(report.started).toBeGreaterThanOrEqual(before);
  expect(report.elapsedMs).toBeGreaterThanOrEqual(0);
  expect(report.started + report.elapsedMs).toBeLessThanOrEqual(Date.now());
  expect(draws).toHaveLength(112);
  for (let start = 0; start < 112; start += 8) {
    const row = Math.floor(start / 16) * 2;
    const expected = [0, 14, 28, 42].flatMap((cell) => requests.slice(cell + row, cell + row + 2));
    // The same authored premise must go first in one pass and second in the next.
    const sequence = draws.slice(start, start + 8);
    const a = sequence.indexOf(z.string().parse(requests[28 + row]));
    const b = sequence.indexOf(z.string().parse(requests[29 + row]));
    expect(b - a).toBe(start % 16 ? -1 : 1);
    expect(sequence.sort()).toEqual(expected.sort());
  }
  for (let i = 0; i < 56; i += 2) {
    const a = ballot.parse(JSON.parse(z.string().parse(requests[i])));
    const b = ballot.parse(JSON.parse(z.string().parse(requests[i + 1])));
    const [left, right] = a.candidates;
    expect(left.slot).toBe(1);
    expect(right.slot).toBe(2);
    expect({ ...left, slot: 2, premise: right.premise }).toEqual(right);
    expect(b).toEqual({
      ...a,
      candidates: [
        { ...right, slot: 1 },
        { ...left, slot: 2 },
      ],
    });
    expect(!!left.premise).toBe(i >= 28);
    if (i % 14 === 0) expect(!!a.patterns).toBe(i === 14 || i === 42);
    expect(requests[i]).not.toMatch(/history|family|tmdb|expected|fictional/);
  }
  expect(requests[42]).toContain("one tide");
  expect(requests[44]).toContain("Four clerks");
  expect(requests[46]).toContain("mixed");
  expect(requests[48]).not.toContain("patterns");
  expect(requests[50]).toContain("ensemble");
  expect(requests[50]).toContain("one hour");
  const parse = (i: number) => ballot.parse(JSON.parse(z.string().parse(requests[i])));
  for (const start of [0, 14, 28, 42]) {
    const patterns = start === 14 || start === 42;
    const pace = parse(start);
    const cast = parse(start + 2);
    expect(pace.patterns).toEqual(
      patterns
        ? [
            { pattern: "deliberate pace", direction: "positive" },
            { pattern: "urgent pace", direction: "negative" },
          ]
        : undefined,
    );
    expect(cast.patterns).toEqual(
      patterns ? [{ pattern: "ensemble", direction: "positive" }] : undefined,
    );
    expect(parse(start + 10)).toEqual({
      ...pace,
      patterns: patterns
        ? [
            { pattern: "deliberate pace", direction: "negative" },
            { pattern: "urgent pace", direction: "positive" },
          ]
        : undefined,
    });
    expect(parse(start + 12)).toEqual({
      ...cast,
      patterns: patterns ? [{ pattern: "solo", direction: "positive" }] : undefined,
    });
  }
  expect(report).toMatchObject({
    version: 2,
    model: rubric.model,
    effort: "low",
    attempts: 112,
    chargedNanoUsd: 6440000,
    reservedNanoUsd: 20652800,
    draws: 2,
    coldStartsSkipped: 1,
  });
  expect(report.cells.map((c) => c.directional.hits)).toEqual([0, 0, 0, 8]);
  expect(report.cells.map((c) => c.directional.ties)).toEqual([8, 8, 8, 0]);
  expect(report.cells[3]?.noEvidence).toMatchObject({ ties: 4, consistent: 2 });
  expect(report.cells[3]?.controls).toMatchObject({
    mixed: { ties: 2 },
    sparse: { ties: 2 },
    unrelated: { consistent: 2 },
  });
  const matched = { bothCorrect: 2, bothWrong: 0, unchanged: 0, inconclusive: 0 };
  const tied = { ...matched, bothCorrect: 0, inconclusive: 2 };
  expect(report.cells.map((c) => c.reversals)).toEqual([
    { pace: tied, cast: tied },
    { pace: tied, cast: tied },
    { pace: tied, cast: tied },
    { pace: matched, cast: matched },
  ]);
  expect(read("summary")).toEqual(report);
  expect(readdirSync(out)).not.toContain("partial.jsonl");
  expect(statSync(out).mode & 0o777).toBe(0o700);
  for (const file of readdirSync(out)) {
    expect(statSync(join(out, file)).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(out, file), "utf8")).not.toMatch(
      /fictional|clerk|ferry|messages|family/,
    );
  }
  await expect(runStoryPilot(args, "fictional", send)).rejects.toThrow();
  expect(draws).toHaveLength(112);
});
it("does not read a source or allow a larger cap, missing key, existing path or a partial reservation", async () => {
  const { args, send, draws, requests, out } = setup(7284);
  await expect(runStoryPilot([...args, "owner.json"], "fictional", send)).rejects.toThrow();
  await expect(runStoryPilot([...args.slice(0, -1), "1.00"], "fictional", send)).rejects.toThrow();
  await expect(runStoryPilot(args, undefined, send)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  await expect(runStoryPilot(args, "fictional", send)).rejects.toThrow(/cost cap/);
  expect(requests).toHaveLength(56);
  expect(draws).toHaveLength(0);
  expect(readdirSync(out)).toEqual([]);
});

it("fits the final uniform input count below the cap with padded inputs and full outputs", async () => {
  const { args, send } = setup(7283);
  expect((await runStoryPilot(args, "fictional", send)).reservedNanoUsd).toBe(99993600);
});

it("exposes a pattern-count shortcut even when all three controls stay quiet", async () => {
  const { args, send } = setup(500, (_, input) => {
    if (!input.patterns?.some((p) => p.direction === "positive")) return first;
    return choose(input, input.patterns.length === 2 ? "one tide" : "Four clerks");
  });
  const { cells } = await runStoryPilot(args, "fictional", send);
  const unchanged = { bothCorrect: 0, bothWrong: 0, unchanged: 2, inconclusive: 0 };
  expect(cells[3]).toMatchObject({
    directional: { hits: 4, misses: 4 },
    noEvidence: { ties: 6, consistent: 0 },
    reversals: { pace: unchanged, cast: unchanged },
  });
});

it("pairs opposite profiles by repetition even when the two repetitions disagree", async () => {
  const { args, send } = setup(500, (i, input) => {
    const vote = followProfile(i, input);
    // Both directions of the first pace repetition are wrong for both profiles.
    return [6, 7, 82, 83].includes(i) ? (vote === first ? second : first) : vote;
  });
  const { cells } = await runStoryPilot(args, "fictional", send);
  expect(cells[3]?.reversals.pace).toEqual({
    bothCorrect: 1,
    bothWrong: 1,
    unchanged: 0,
    inconclusive: 0,
  });
});

it("separates reliably wrong reversals from a failed response in just one draw", async () => {
  const { args, send } = setup(500, (i, input) => {
    // The combined cell gets its first mirrored pace draw after the premises-only cell.
    if (i === 82) return answer('{"order":[2,2]}');
    return followProfile(i, input) === first ? second : first;
  });
  const { cells } = await runStoryPilot(args, "fictional", send);
  expect(cells[3]?.reversals).toEqual({
    pace: { bothCorrect: 0, bothWrong: 1, unchanged: 0, inconclusive: 1 },
    cast: { bothCorrect: 0, bothWrong: 2, unchanged: 0, inconclusive: 0 },
  });
});

it("separates reverse-only invalids, positional reversals, opposing votes and uncertain failures", async () => {
  const { args, send } = setup(500, (i) => {
    // Baseline forward/reverse pairs start at attempts 0, 14, 20, 26, 32, 46, 52.
    if (i === 1) return answer('{"order":[2,2]}');
    if (i === 26) throw new DOMException("timeout", "TimeoutError");
    if (i === 53) return {};
    return [14, 15, 21].includes(i) ? second : first;
  });
  const report = await runStoryPilot(args, "fictional", send);
  expect(report.cells[0]?.directional).toEqual({
    hits: 0,
    misses: 1,
    ties: 4,
    secondSlot: 1,
    invalid: 2,
  });
  expect(report.cells[0]?.noEvidence).toEqual({
    ties: 5,
    secondSlot: 0,
    consistent: 0,
    invalid: 1,
  });
  expect(report).toMatchObject({ uncertain: 2, invalid: 2, timeouts: 1, chargedNanoUsd: 6693800 });
});

it("keeps reconciled votes private after a rate limit without scoring an incomplete run", async () => {
  const { args, send, out, read } = setup(500, (i) => (i % 2 === 0 ? first : second));
  let attempts = 0;
  const limited: typeof fetch = (url, init) => {
    if (url === "https://api.anthropic.com/v1/messages" && ++attempts === 30)
      return Promise.resolve(new Response(null, { status: 429 }));
    return send(url, init);
  };
  await expect(runStoryPilot(args, "fictional", limited)).rejects.toThrow(/HTTP 429/);
  expect(attempts).toBe(30);
  expect(read("reservation")).toMatchObject({ attempts: 112, reservedNanoUsd: 20652800 });
  const partial = join(out, "partial.jsonl");
  expect(statSync(partial).mode & 0o777).toBe(0o600);
  const journal = readFileSync(partial, "utf8").trim().split("\n");
  expect(journal).toHaveLength(29);
  for (const [index, line] of journal.entries()) {
    expect(JSON.parse(line)).toEqual({
      attempt: index + 1,
      draw: { order: index % 2 === 0 ? [1, 2] : [2, 1] },
      charged: 57500,
      input: 500,
      output: 15,
      uncertain: false,
    });
  }
  expect(verify(out).status).toBe(1);
  await expect(runStoryPilot(args, "fictional", limited)).rejects.toThrow();
  expect(attempts).toBe(30);
});

it("keeps the entire reservation and stops immediately on an overage", async () => {
  const { args, send, read, draws, out } = setup(500, () => ({
    ...first,
    usage: { input_tokens: 565, output_tokens: 5 },
  }));
  await expect(runStoryPilot(args, "fictional", send)).rejects.toThrow(/outside reservation/);
  expect(draws).toHaveLength(1);
  expect(read("reservation")).toMatchObject({ attempts: 112, reservedNanoUsd: 20652800 });
  expect(readdirSync(out)).toEqual(["reservation.json"]);
});

it("spreads a short outage across matched story variants and reversed positions", async () => {
  const { args, send } = setup(500, (i) => {
    if (i < 8) throw new DOMException("outage", "TimeoutError");
    return first;
  });
  const report = await runStoryPilot(args, "fictional", send);
  expect(report.cells.map((c) => c.directional.invalid)).toEqual([1, 1, 1, 1]);
  expect(report.timeouts).toBe(8);
});

function verify(directory: string) {
  return spawnSync(
    process.execPath,
    [
      "node_modules/jiti/lib/jiti-cli.mjs",
      "scripts/eval-discover.ts",
      "--verify-stories",
      directory,
    ],
    { encoding: "utf8", timeout: 10000, env: {} },
  );
}

it.each(["directory", "reservation.json", "recording.json", "summary.json"])(
  "requires one private location for completed story evidence (%s)",
  async (name) => {
    const { args, out, send } = setup();
    await runStoryPilot(args, "fictional", send);
    const alias = out + "-copy";
    if (name === "directory") symlinkSync(out, alias);
    else linkSync(join(out, name), alias);
    const denied = verify(name === "directory" ? alias : out);
    expect(denied.status).toBe(1);
    expect(denied.stdout).toBe("");
    expect(denied.stderr).not.toContain(out);
    rmSync(alias);
    expect(verify(out).status).toBe(0);
  },
);

it.each(["reservation.json", "recording.json", "summary.json", "partial.jsonl"])(
  "rejects linked or interrupted story evidence privately (%s)",
  async (name) => {
    const { args, out, send } = setup();
    await runStoryPilot(args, "fictional", send);
    expect(verify(out).status).toBe(0);
    const path = join(out, name);
    if (name === "partial.jsonl") {
      // The three final files alone cannot certify that journal cleanup finished.
      writeFileSync(path, '{"attempt":1}\n', { mode: 0o600, flag: "wx" });
    } else {
      // Preserve every byte and permission, changing only the location of one receipt.
      const original = out + "-" + name;
      renameSync(path, original);
      symlinkSync(original, path);
    }
    const denied = verify(out);
    expect(denied.status).toBe(1);
    expect(denied.stdout).toBe("");
    expect(denied.stderr).not.toContain(out);
  },
);

async function storyReplay() {
  const { args, out, send } = setup(500, (i) => {
    if (i === 0) throw new DOMException("timeout", "TimeoutError");
    return first;
  });
  const report = await runStoryPilot(args, "fictional", send);
  return { out, report };
}

it("replays both orders and controls offline", async () => {
  const { out, report } = await storyReplay();
  const replay = verify(out);
  expect(replay.status, replay.stderr).toBe(0);
  expect(JSON.parse(replay.stdout)).toMatchObject({
    study: "story-replay",
    source: "synthetic",
    apiCalls: 0,
    costUsd: 0,
    cells: report.cells,
    timeouts: 1,
    result: report.result,
    fingerprint: report.fingerprint,
  });
  expect(replay.stdout).not.toMatch(/chargedNanoUsd|elapsedMs|clerk|history/);
});

it.each(["reordered", "mispriced", "public"])(
  "refuses %s story evidence privately",
  async (change) => {
    const { out, report } = await storyReplay();
    const summary = join(out, "summary.json");
    if (change === "public") chmodSync(summary, 0o644);
    else if (change === "reordered") {
      report.cells.reverse();
      writeFileSync(summary, JSON.stringify(report));
    } else {
      const forged = { ...report, chargedNanoUsd: 111 * 57500 + 100 };
      writeFileSync(summary, JSON.stringify(forged));
    }
    const denied = verify(out);
    expect(denied.status).toBe(1);
    expect(denied.stdout).toBe("");
    expect(denied.stderr).not.toContain(out);
  },
);

it("binds recorded votes to the fixed experiment, reservation, failure totals and usage", async () => {
  const { args, out, read, send } = setup();
  const report = await runStoryPilot(args, "fictional", send);
  const reservation = read("reservation");
  const recording = z
    .array(z.object({ forward: z.array(z.json()), reverse: z.array(z.json()) }))
    .parse(JSON.parse(readFileSync(join(out, "recording.json"), "utf8")));
  const check = (changes: object, ledger: object = reservation) =>
    verifyStories(ledger, recording, { ...report, ...changes });
  expect(check({}).cells).toEqual(report.cells);
  for (const change of [
    { chargedNanoUsd: report.chargedNanoUsd - 100 },
    { chargedNanoUsd: report.reservedNanoUsd + 1 },
    { attempts: 111 },
    { version: 1 },
    { timeouts: 1 },
    { inputTokens: undefined },
    { p50Ms: 100, p95Ms: 1 },
    { result: "bad" },
    { fingerprint: "bad" },
    { uncertain: 1 },
    { truncated: 1 },
    { p95Ms: report.elapsedMs + 2 },
    { outputTokens: 0, chargedNanoUsd: report.inputTokens * 100 },
  ])
    expect(() => check(change)).toThrow();
  expect(() => check({}, { ...reservation, hash: "wrong" })).toThrow();
  expect(() => check({}, { ...reservation, reservedNanoUsd: 1 })).toThrow();
  expect(() =>
    check({ reservedNanoUsd: 100000001 }, { ...reservation, reservedNanoUsd: 100000001 }),
  ).toThrow();
  expect(() =>
    check(
      { reservedNanoUsd: report.chargedNanoUsd },
      { ...reservation, reservedNanoUsd: report.chargedNanoUsd },
    ),
  ).toThrow();
  const row = recording[0];
  if (!row) throw Error("Missing votes");
  row.forward[0] = { order: [2, 1] };
  expect(() => check({})).toThrow();
  expect(() => check({ result: digest(recording) })).toThrow();
  row.forward[0] = { order: [1, 1] };
  expect(() => check({ result: digest(recording) })).toThrow();
  row.forward.pop();
  expect(() => check({ result: digest(recording) })).toThrow();
});

it("checks sequential latency for all 112 story draws with rounded samples", async () => {
  const { args, out, read, send } = setup();
  const report = await runStoryPilot(args, "fictional", send);
  const recording = z
    .array(z.json())
    .parse(JSON.parse(readFileSync(join(out, "recording.json"), "utf8")));
  const replay = (elapsedMs: number) =>
    verifyStories(read("reservation"), recording, { ...report, elapsedMs, p50Ms: 10, p95Ms: 100 });
  // Nearest ranks 56 and 107 require 51 × 9.5 ms and 6 × 99.5 ms.
  expect(replay(1081).cells).toEqual(report.cells);
  expect(() => replay(1080)).toThrow();
});
