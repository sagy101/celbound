import { spawnSync } from "node:child_process";
import {
  existsSync,
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLedger } from "../../../../scripts/evaluation-ledger";
import { expect, it, vi, onTestFinished } from "vitest";
import { z } from "zod";
import { rankingApiVersion } from "../../../integrations/anthropic/client";
import { runCapture } from "../../../../scripts/paid-comparison";
import { options } from "./budget";
import { pairedReport } from "./paired-report";
import { attachRecording } from "./recording";
import { sample, sampleOutcomes } from "./synthetic";
import { digest, freeze } from "./snapshot";

const key = "fictional-credential";
const base = "https://api.anthropic.com/v1/messages";
const manifest = freeze([sample()]);
const reply = {
  model: "claude-haiku-5-5",
  usage: { input_tokens: 3010, output_tokens: 100 },
  content: [{ type: "text", text: '{"order":[12,11,10,9,8,7,6,5,4,3,2,1]}' }],
  stop_reason: "end_turn",
  id: "private-response-id",
};

function setup() {
  const root = mkdtempSync(join(tmpdir(), "private-live-trial-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const path = join(root, "input.json");
  writeFileSync(path, JSON.stringify(manifest), { mode: 0o600 });
  const out = join(root, "run");
  const read = (name: string) =>
    z
      .record(z.string(), z.json())
      .parse(JSON.parse(readFileSync(join(out, name + ".json"), "utf8")));
  const args = [
    "--live",
    path,
    "--out",
    out,
    "--arms",
    "deployed,rubric",
    "--draws",
    "3",
    "--max-usd",
    "0.10",
  ];
  const send = vi.fn<typeof fetch>((url) => {
    if (url === base + "/count_tokens")
      return Promise.resolve(Response.json({ input_tokens: 3000 }));
    expect(read("reservation")).toMatchObject({ attempts: 6, reservedNanoUsd: 2658000 });
    return Promise.resolve(Response.json(reply));
  });
  const saved = (arm: string) => ({
    arm,
    receipt: read(arm + ".receipt"),
    recorded: read(arm + ".recording"),
  });
  const replay = (summary: object, a = "deployed", b = "rubric") =>
    pairedReport(manifest, sampleOutcomes(manifest), saved(a), saved(b), summary);
  return { args, send, out, read, path, replay, saved };
}

it("counts the exact anonymous prompt, reserves the group first and saves reusable evidence privately", async () => {
  const { args, send, out, read } = setup();
  const summary = await runCapture(args, key, send);
  const calls = send.mock.calls;
  expect(calls.map(([url]) => url)).toEqual([
    base + "/count_tokens",
    base + "/count_tokens",
    ...Array.from({ length: 6 }, () => base),
  ]);
  for (const [, init] of calls) {
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: {
        "anthropic-version": rankingApiVersion,
        "x-api-key": key,
        "content-type": "application/json",
      },
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.body).not.toMatch(
      /caseId|cutoff|context|events|tmdbId|priorWatches|fictional-credential/,
    );
  }
  const body = (i: number) =>
    z.record(z.string(), z.json()).parse(JSON.parse(z.string().parse(calls[i]?.[1]?.body)));
  for (const [index, first] of [
    [0, 2],
    [1, 3],
  ] as const) {
    expect(body(index)).not.toHaveProperty("max_tokens");
    expect(body(index)).toMatchObject({
      model: reply.model,
      thinking: { type: "disabled" },
      output_config: { effort: "low" },
    });
    expect({ ...body(index), max_tokens: 256 }).toEqual(body(first));
  }
  expect(summary.accounting).toMatchObject({
    attempts: 6,
    reservedNanoUsd: 2658000,
    chargedNanoUsd: 2106000,
    uncertain: 0,
  });
  expect(summary.variants[0]).toMatchObject({
    arm: "deployed",
    attempts: 3,
    valid: 3,
    inputTokens: 9030,
    outputTokens: 300,
    chargedNanoUsd: 1053000,
    model: reply.model,
    uncertain: 0,
  });
  expect(summary.variants[0]?.p50Ms).toBeGreaterThanOrEqual(0);
  expect(summary.variants[0]?.p95Ms).toBeGreaterThanOrEqual(0);
  expect(read("summary")).toEqual(summary);
  expect(statSync(out).mode & 0o777).toBe(0o700);
  for (const file of readdirSync(out)) {
    expect(statSync(join(out, file)).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(out, file), "utf8")).not.toMatch(
      /private-response-id|fictional-credential|Quiet|priorWatches|system|messages/,
    );
  }
  const scored = attachRecording(
    manifest,
    sampleOutcomes(manifest),
    read("deployed.receipt"),
    read("deployed.recording"),
  );
  expect(scored.outcomes[0]?.draws).toHaveLength(3);
  await expect(runCapture(args, key, send)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(8);
});

it("refuses a linked manifest before counting or generating", async () => {
  const { args, path, out, send } = setup();
  linkSync(path, path + ".alias");
  await expect(runCapture(args, key, send)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  expect(existsSync(out)).toBe(false);
});

it("refuses private outputs inside an extracted Docker build before calling a provider", async () => {
  const { args, send, out } = setup();
  const nested = join(out, "reports");
  mkdirSync(nested, { recursive: true });
  writeFileSync(join(out, "Dockerfile"), "COPY . /app");
  const target = join(nested, "study");
  await expect(runCapture(args.with(3, target), key, send)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  expect(existsSync(target)).toBe(false);
});

it("blocks malformed settings, missing key, in-repository writes and over-budget generation", async () => {
  const { args, send, out } = setup();
  for (const invalid of [
    args.slice(1),
    args.with(-1, "0.100000001"),
    args.with(-1, "1e-3"),
    args.with(5, "deployed,deployed"),
    args.with(3, join(process.cwd(), "private-output")),
    args.concat("--extra"),
  ]) {
    await expect(runCapture(invalid, key, send)).rejects.toThrow();
  }
  await expect(runCapture(args, " ", send)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  expect(existsSync(out)).toBe(false);
  await expect(runCapture(args.with(-1, "0.002657999"), key, send)).rejects.toThrow();
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    base + "/count_tokens",
    base + "/count_tokens",
  ]);
  expect(existsSync(join(out, "reservation.json"))).toBe(false);
});

it.each([{}, { input_tokens: 0 }, { input_tokens: 100000 }])(
  "fails before reserving when count or margin is unsafe",
  async (data) => {
    const { args, send, out } = setup();
    send.mockResolvedValueOnce(Response.json(data));
    await expect(runCapture(args, key, send)).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
    expect(existsSync(join(out, "reservation.json"))).toBe(false);
  },
);

it("does not retry timeout or malformed data and keeps uncertain charges", async () => {
  const { args, send, read, replay } = setup();
  send
    .mockResolvedValueOnce(Response.json({ input_tokens: 3000 }))
    .mockResolvedValueOnce(Response.json({ input_tokens: 3000 }))
    .mockRejectedValueOnce(new DOMException("private body", "TimeoutError"))
    .mockResolvedValueOnce(new Response("private reply"))
    .mockResolvedValueOnce(Response.json({ ...reply, stop_reason: "max_tokens" }));
  const result = await runCapture(args, key, send);
  expect(result.accounting).toMatchObject({ attempts: 6, uncertain: 2, chargedNanoUsd: 2290000 });
  expect(result.variants[0]).toMatchObject({
    valid: 2,
    timeouts: 1,
    invalid: 0,
    truncated: 0,
    uncertain: 1,
  });
  expect(result.variants[1]).toMatchObject({
    valid: 1,
    timeouts: 0,
    invalid: 2,
    truncated: 1,
    uncertain: 1,
  });
  expect(read("deployed.recording")).toMatchObject({
    rows: [
      {
        draws: [
          { failure: "timeout" },
          { order: Array.from({ length: 12 }, (_, i) => 12 - i) },
          { order: Array.from({ length: 12 }, (_, i) => 12 - i) },
        ],
      },
    ],
  });
  expect(read("rubric.recording")).toMatchObject({
    rows: [
      {
        draws: [
          { failure: "invalid" },
          { failure: "invalid" },
          { order: Array.from({ length: 12 }, (_, i) => 12 - i) },
        ],
      },
    ],
  });
  const report = await replay(result);
  expect(report.capture?.accounting).toEqual(result.accounting);
  expect(report.capture?.challenger).toMatchObject({ invalid: 2, uncertain: 1, truncated: 1 });
  const incorrect = structuredClone(result);
  const first = incorrect.variants[0];
  if (!first) throw Error("Missing variant");
  first.timeouts = 0;
  first.transport = 1;
  await expect(replay(incorrect)).rejects.toThrow(/recording/);
  expect(JSON.stringify(result)).not.toContain("private");
  expect(send).toHaveBeenCalledTimes(8);
});

it.each(["http", "cache", "usage"])(
  "stops after %s, preserving the reservation and no false completion",
  async (fault) => {
    const { args, send, read, out } = setup();
    send
      .mockResolvedValueOnce(Response.json({ input_tokens: 3000 }))
      .mockResolvedValueOnce(Response.json({ input_tokens: 3000 }))
      .mockResolvedValueOnce(
        fault === "http"
          ? new Response("private reply", { status: 429 })
          : Response.json({
              ...reply,
              usage: {
                ...reply.usage,
                ...(fault === "cache" ? { cache_read_input_tokens: 1 } : { input_tokens: 3151 }),
              },
            }),
      );
    await expect(runCapture(args, key, send)).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(3);
    expect(read("reservation")).toMatchObject({ attempts: 6 });
    expect(existsSync(join(out, "summary.json"))).toBe(false);
  },
);

it("never defaults to a key or prints private input on a CLI error", () => {
  const { args } = setup();
  const result = spawnSync(
    process.execPath,
    ["node_modules/jiti/lib/jiti-cli.mjs", "scripts/capture-discover.ts", ...args],
    { env: {}, encoding: "utf8", timeout: 8000 },
  );
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("Claude_API_KEY");
  expect(result.stderr).not.toMatch(/private-live-trial-|Quiet|input.json/);
});

it("refuses shared manifests and oversized plans before provider access", async () => {
  const { args, send, path, out } = setup();
  chmodSync(path, 0o644);
  await expect(runCapture(args, key, send)).rejects.toThrow();
  expect(existsSync(out)).toBe(false);
  chmodSync(path, 0o600);
  const large = freeze(Array.from({ length: 21 }, (_, i) => ({ ...sample(), caseId: i + 1 })));
  writeFileSync(path, JSON.stringify(large));
  await expect(runCapture(args, key, send)).rejects.toThrow(/120/);
  expect(send).not.toHaveBeenCalled();
});

it("omits private prompts and response bodies from operator output on HTTP failure", () => {
  const { args, out } = setup();
  const ledger = out + ".sqlite";
  createLedger(ledger);
  const stub =
    'globalThis.fetch = () => Promise.resolve(new Response("private reply", { status: 403 }))';
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "data:text/javascript," + encodeURIComponent(stub),
      "node_modules/jiti/lib/jiti-cli.mjs",
      "scripts/capture-discover.ts",
      ...args,
    ],
    { env: { Claude_API_KEY: key, CELBOUND_EVAL_LEDGER: ledger }, encoding: "utf8", timeout: 8000 },
  );
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("count_tokens HTTP 403");
  expect(result.stderr).not.toMatch(
    /private reply|private-live-trial-|fictional-credential|Quiet|input.json|system|messages\[/,
  );
});

it("keeps matched calls adjacent and attributes usage to the right policy during an outage", async () => {
  const { args, path, read, saved } = setup();
  const one = sample();
  const two = { ...one, caseId: 2, cutoff: one.cutoff + 1, context: { "Tag: Quiet": 9 } };
  const input = freeze([one, two]);
  writeFileSync(path, JSON.stringify(input));
  let counted = 0;
  const sent: string[] = [];
  let firstPrompt = "";
  const send = vi.fn<typeof fetch>((url, init) => {
    if (url === base + "/count_tokens")
      return Promise.resolve(Response.json({ input_tokens: counted++ % 2 === 0 ? 500 : 3000 }));
    const req = z
      .object({ system: z.string(), messages: z.json() })
      .parse(JSON.parse(z.string().parse(init?.body)));
    firstPrompt ||= req.system;
    const arm = firstPrompt === req.system ? "A" : "B";
    sent.push(arm + JSON.stringify(req.messages));
    if (sent.length <= 6) throw new DOMException("offline", "TimeoutError");
    return Promise.resolve(
      Response.json({
        ...reply,
        usage: { input_tokens: arm === "A" ? 1500 : 2100, output_tokens: 100 },
      }),
    );
  });
  const result = await runCapture(args, key, send);
  expect(result.variants).toMatchObject([
    { timeouts: 3, uncertain: 3, inputTokens: 4500 },
    { timeouts: 3, uncertain: 3, inputTokens: 6300 },
  ]);
  // The timed-out ballot was smaller. Its hold need not cover another ballot's usage.
  const labels = sampleOutcomes(input);
  for (const row of labels.outcomes) row.start = null;
  await expect(
    pairedReport(input, labels, saved("deployed"), saved("rubric"), result),
  ).resolves.toBeDefined();
  expect(sent).toHaveLength(12);
  const leaders = [];
  for (let i = 0; i < sent.length; i += 2) {
    const a = sent[i],
      b = sent[i + 1];
    expect(a?.slice(1)).toBe(b?.slice(1));
    expect(a?.[0]).not.toBe(b?.[0]);
    leaders.push(a?.[0]);
  }
  expect(leaders.filter((a) => a === "A")).toHaveLength(3);
  for (const name of ["deployed", "rubric"])
    expect(read(name + ".recording")).toMatchObject({
      rows: [
        { draws: Array(3).fill({ failure: "timeout" }) },
        { draws: Array(3).fill({ order: Array.from({ length: 12 }, (_, i) => 12 - i) }) },
      ],
    });
});

it("joins only the original capture costs to a reversed pair and keeps replay free", async () => {
  const { args, send, read, out, path } = setup();
  const summary = await runCapture(args, key, send);
  const labels = join(out, "labels.json");
  writeFileSync(labels, JSON.stringify(sampleOutcomes(manifest)), { mode: 0o600 });
  const files = (arm: string) => [
    arm,
    join(out, arm + ".receipt.json"),
    join(out, arm + ".recording.json"),
  ];
  const command = (mode: string, ...options: string[]) =>
    spawnSync(
      process.execPath,
      [
        "node_modules/jiti/lib/jiti-cli.mjs",
        "scripts/eval-discover.ts",
        mode,
        path,
        labels,
        ...files("rubric"),
        ...files("deployed"),
        ...options,
      ],
      { env: {}, encoding: "utf8", timeout: 8000 },
    );
  const original = join(out, "summary.json");
  const option = ["--summary", original];
  chmodSync(original, 0o644);
  const exposed = command("--paired-json", ...option);
  expect(exposed.status).toBe(1);
  expect(exposed.stdout).toBe("");
  expect(exposed.stderr).not.toContain(out);
  chmodSync(original, 0o600);
  const json = command("--paired-json", ...option);
  expect(json.status, json.stderr).toBe(0);
  expect(JSON.parse(json.stdout)).toMatchObject({
    costUsd: 0,
    apiCalls: 0,
    capture: {
      accounting: summary.accounting,
      incumbent: summary.variants[1],
      challenger: summary.variants[0],
    },
  });
  const md = command("--paired", ...option);
  expect(md.stdout).toContain("$0.001053000");
  expect(md.stdout).toContain("$0.002106000");
  expect(md.stdout).toContain("p95");
  expect(md.stdout).toContain("0 API calls");
  expect(command("--paired", ...option, "ignored").status).toBe(1);
  const another = setup();
  await runCapture(another.args, key, another.send);
  const mismatch = command("--paired", "--summary", join(another.out, "summary.json"));
  expect(mismatch.status).toBe(1);
  expect(mismatch.stdout).toBe("");
  expect(mismatch.stderr).not.toContain(z.string().parse(read("summary").sha256));
}, 15000);

it("refuses unbalanced usage, inconsistent requests and private summary fields", async () => {
  const { args, send, replay } = setup();
  const result = await runCapture(args, key, send);
  const [a, b] = result.variants;
  if (!a || !b) throw Error("Missing variant");
  for (const changes of [
    { sha256: "a".repeat(64) },
    { config: { ...result.config, capNanoUsd: 1 } },
    { accounting: { ...result.accounting, inputTokens: 0 } },
    { accounting: { ...result.accounting, reservedNanoUsd: result.accounting.chargedNanoUsd } },
    { variants: [{ ...a, p95Ms: result.elapsedMs + 100 }, b] },
    { variants: [b, a] },
    { variants: [{ ...a, model: "other" }, b] },
    { variants: [{ ...a, raw: "private" }, b] },
    { variants: [{ ...a, p50Ms: 5, p95Ms: 2 }, b] },
    {
      variants: [
        { ...a, chargedNanoUsd: a.chargedNanoUsd + 1 },
        { ...b, chargedNanoUsd: b.chargedNanoUsd - 1 },
      ],
    },
  ])
    await expect(replay({ ...result, ...changes })).rejects.toThrow();
});

it("rejects impossible retained reservations and latencies on a single timed-out draw", async () => {
  const { args, replay } = setup();
  const result = await runCapture(args.with(7, "1"), key, (url) =>
    url === base + "/count_tokens"
      ? Promise.resolve(Response.json({ input_tokens: 3000 }))
      : Promise.reject(new DOMException("offline", "TimeoutError")),
  );
  expect((await replay(result)).capture?.accounting.uncertain).toBe(2);
  await expect(
    replay({
      ...result,
      accounting: { ...result.accounting, chargedNanoUsd: 2 },
      variants: result.variants.map((v) => ({ ...v, chargedNanoUsd: 1 })),
    }),
  ).rejects.toThrow();
  await expect(
    replay({
      ...result,
      elapsedMs: 200,
      variants: result.variants.map((v) => ({ ...v, p50Ms: 1, p95Ms: 50 })),
    }),
  ).rejects.toThrow();
});

async function interruptedRun(mode: "standard" | "adaptive") {
  const { args, path, out, replay } = setup();
  const adaptive = mode === "adaptive";
  const command = adaptive ? ["--adaptive-pilot", path, "--out", out, "--max-usd", "1.00"] : args;
  const policies = adaptive ? 4 : 2;
  let call = 0;
  const report = await runCapture(command, key, (url, init) => {
    if (url === base + "/count_tokens")
      return Promise.resolve(Response.json({ input_tokens: 3000 }));
    const { model } = z
      .object({ model: z.string() })
      .parse(JSON.parse(z.string().parse(init?.body)));
    // One timeout per policy, one partial reply, then varying observed token counts.
    if (++call <= policies) throw new DOMException("offline", "TimeoutError");
    const usage =
      call === policies + 1
        ? { input_tokens: 3000 }
        : { input_tokens: 3000 + call, output_tokens: 100 };
    return Promise.resolve(Response.json({ ...reply, model, usage }));
  });
  const check = (data: object) => (adaptive ? replay(data, "adaptive", "sonnet") : replay(data));
  return { report, check };
}

it.each(["standard", "adaptive"] as const)(
  "checks one common reservation for all three %s draws of one ballot",
  async (mode) => {
    const { report, check } = await interruptedRun(mode);
    expect((await check(report)).capture?.accounting.uncertain).toBe(report.variants.length + 1);
    for (const change of ["too small", "fractional", "wrong total"]) {
      const edited = structuredClone(report);
      const policy =
        change === "fractional"
          ? edited.variants.find((v) => v.uncertain === 2)
          : edited.variants.find((v) => v.arm === (mode === "adaptive" ? "sonnet" : "deployed"));
      if (!policy) throw Error("Missing policy");
      const unit = policy.model === "claude-sonnet-5-5" ? 2000 : 100;
      // All totals reconcile. The shared count must cover every known draw,
      // be integral, and explain the whole-run reservation.
      const delta = (change === "too small" ? -200 : 1) * unit;
      if (change === "too small") edited.accounting.reservedNanoUsd += delta * 3;
      policy.chargedNanoUsd += delta;
      edited.accounting.chargedNanoUsd += delta;
      await expect(check(edited), change).rejects.toThrow(/reservation/);
    }
  },
);

it.each(["standard", "adaptive"] as const)(
  "checks sequential latency across every %s policy including timeouts",
  async (mode) => {
    const { report, check } = await interruptedRun(mode);
    // The two slowest rounded samples per policy require at least 99.5 + 299.5 ms.
    const variants = report.variants.map((v) => ({ ...v, p50Ms: 100, p95Ms: 300 }));
    const elapsedMs = variants.length * 399;
    await expect(check({ ...report, variants, elapsedMs })).resolves.toBeDefined();
    await expect(check({ ...report, variants, elapsedMs: elapsedMs - 2 })).rejects.toThrow(
      /latency/,
    );
  },
);

it("never joins a paid success to an offline budget fallback", async () => {
  const { args, send, read, out, replay } = setup();
  const result = await runCapture(args, key, send);
  const saved = read("deployed.recording");
  const recording = {
    ...saved,
    rows: [
      {
        caseId: manifest.cases[0]?.caseId,
        draws: Array.from({ length: 3 }, () => ({ failure: "budget" })),
      },
    ],
  };
  const receipt = { ...read("deployed.receipt"), result: digest(recording) };
  writeFileSync(join(out, "deployed.recording.json"), JSON.stringify(recording));
  writeFileSync(join(out, "deployed.receipt.json"), JSON.stringify(receipt));
  const first = result.variants[0];
  if (!first) throw Error("Missing policy");
  first.receipt = digest(receipt);
  await expect(replay(result)).rejects.toThrow(/Capture does not match recording/);
});

it("isolates the four policies of each pilot", () => {
  const settings = { mode: "adaptive-pilot", capNanoUsd: 1_000_000_000 };
  const first = options.parse(settings);
  const second = options.parse(settings);
  expect(first.arms).not.toBe(second.arms);
  expect(first.arms).toEqual(second.arms);
});

it("keeps four-policy adaptive totals distinct from the selected pair", async () => {
  const { path, out, replay } = setup();
  const result = await runCapture(
    ["--adaptive-pilot", path, "--out", out, "--max-usd", "1.00"],
    key,
    (url, init) => {
      if (url === base + "/count_tokens")
        return Promise.resolve(Response.json({ input_tokens: 3000 }));
      const { model } = z
        .object({ model: z.string() })
        .parse(JSON.parse(z.string().parse(init?.body)));
      return Promise.resolve(Response.json({ ...reply, model }));
    },
  );
  const pending = replay(result, "sonnetMedium", "adaptive");
  result.accounting.attempts = 0;
  expect((await pending).capture).toMatchObject({
    policies: 4,
    accounting: { attempts: 12 },
    incumbent: { arm: "sonnetMedium", attempts: 3, chargedNanoUsd: 21060000 },
    challenger: { arm: "adaptive", attempts: 3, chargedNanoUsd: 1053000 },
  });
});
