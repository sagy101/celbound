// Mount this test in a network-disabled container. Only the bundled CLI ships.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const cli = "/app/operator/capture-discover.mjs";
const key = "fictional-smoke";
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

function manifest() {
  const candidates = [1, 2].map((id) => ({
    id,
    tmdbId: id,
    genres: [],
    features: { ["Tag: " + String(id)]: 1 },
    quality: 80,
    popularity: 10,
    recommended: false,
  }));
  const cases = [
    {
      caseId: 1,
      cutoff: 1,
      candidates,
      events: [],
      context: { "Tag: 1": 1 },
      library: [],
      dismissed: [],
      sequels: [],
      stale: [],
    },
  ];
  const data = { version: 1, cases, slots: [[1, 2]] };
  return { ...data, sha256: digest(JSON.stringify(data)) };
}

// The child preloads this file before executing the real operator entry point.
function fakeProvider() {
  globalThis.fetch = (url, init) => {
    assert(typeof url === "string");
    const count = url.endsWith("/count_tokens");
    appendFileSync("calls", count ? "c" : "g");
    assert.equal(new Headers(init?.headers).get("x-api-key"), key);
    if (count) return Promise.resolve(Response.json({ input_tokens: 500 }));
    assert(typeof init?.body === "string");
    const model = init.body.includes("claude-sonnet-5-5")
      ? "claude-sonnet-5-5"
      : "claude-haiku-5-5";
    // The position and tradeoff pilots send full anonymous ballots. All other smoke
    // fixtures have just two choices.
    const countSlots = init.body.match(/\\"slot\\":/g)?.length ?? 2;
    const order = Array.from({ length: countSlots }, (_, i) => i + 1);
    return Promise.resolve(
      Response.json({
        model,
        usage: { input_tokens: 500, output_tokens: 15 },
        stop_reason: "end_turn",
        content: [{ type: "text", text: JSON.stringify({ order }) }],
      }),
    );
  };
}

function smokeResearch(root: string) {
  const file = join(root, "tracktv.sqlite");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE kv(key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  function research(...args: string[]) {
    const read = spawnSync(process.execPath, ["/app/operator/research.mjs", ...args], {
      encoding: "utf8",
      env: { DISCOVER_MEASUREMENT: "1", DISCOVER_ARCHIVE_MEASUREMENT: "1" },
      timeout: 10000,
    });
    assert.equal(read.status, 0, read.stderr);
    return read.stdout;
  }
  assert.deepEqual(JSON.parse(research("readiness", root)), {
    version: 1,
    active: false,
    events: 0,
    activeScopes: [],
    intervals: [],
  });
  assert.deepEqual(readdirSync(root), ["tracktv.sqlite"]);

  // Only the standalone bundle ships. Projection must exclude the playback event.
  const since = Date.now();
  const interval = randomUUID();
  const id = randomUUID();
  const event = JSON.stringify({
    version: 1,
    id,
    interval,
    at: since,
    scope: "cinema",
    payload: {
      kind: "cinema",
      tmdbId: 11,
      episodeId: 12,
      event: "resume",
      position: 18,
      duration: 1440,
      mode: "ranges",
      completion: null,
      rewatch: false,
    },
  });
  const period = {
    id: interval,
    since,
    until: null,
    expiresAt: since + 90 * 86400000,
    notice: 1,
    days: 90,
    archive: false,
    interactions: false,
    providers: true,
    count: 1,
    gaps: 0,
    bytes: Buffer.byteLength(event),
  };
  const binding = randomUUID();
  db.prepare("INSERT INTO kv VALUES('research/control', ?)").run(
    JSON.stringify({ revision: 1, binding, intervals: [period] }),
  );
  const write = db.prepare("INSERT INTO kv VALUES (?,?)");
  write.run("research/cinema/" + interval, "1");
  write.run("research/event/" + id, event);
  db.close();
  const marker = join(root, ".research-binding");
  writeFileSync(marker, "", { flag: "wx", mode: 0o600 });
  const { ino, birthtimeNs } = statSync(marker, { bigint: true });
  writeFileSync(
    marker,
    [binding, statSync(file, { bigint: true }).ino, ino, birthtimeNs].join("."),
  );
  assert.partialDeepStrictEqual(JSON.parse(research("project", root, String(since))), {
    included: 0,
    remaining: 20,
    sha256: null,
  });
  const destination = join(mkdtempSync(join(tmpdir(), "private-export-")), "out");
  assert.partialDeepStrictEqual(JSON.parse(research("export", root, destination)), { exported: 1 });
  assert.deepEqual(
    JSON.parse(readFileSync(join(destination, "events.jsonl"), "utf8")),
    JSON.parse(event),
  );
}

function smoke() {
  assert.notEqual(process.getuid?.(), 0);
  const root = mkdtempSync(join(tmpdir(), "operator-"));
  smokeResearch(root);
  const manifestPath = join(root, "input.json");
  writeFileSync(manifestPath, JSON.stringify(manifest()), { mode: 0o600 });
  const calls = join(root, "calls");
  const env = { CELBOUND_EVAL_LEDGER: join(root, "study.sqlite") };
  function budget(option: string, expected: object) {
    const result = spawnSync(process.execPath, [cli, option], {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 10000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.partialDeepStrictEqual(JSON.parse(result.stdout), expected);
  }
  budget("--init-budget", {
    runs: 0,
    remainingNanoUsd: 150_000_000_000,
  });
  function run(args: string[], counts: number, draws: number, withKey = true) {
    writeFileSync(calls, "");
    const result = spawnSync(process.execPath, ["--import", import.meta.url, cli, ...args], {
      cwd: root,
      env: withKey ? { ...env, Claude_API_KEY: key } : {},
      encoding: "utf8",
      timeout: 10000,
    });
    assert.equal(result.status, draws ? 0 : 1, result.stderr);
    assert.equal(readFileSync(calls, "utf8"), "c".repeat(counts) + "g".repeat(draws));
    assert.doesNotMatch(result.stderr + result.stdout, /fictional-smoke|Tag: 1|input\.json/);
    if (!draws) {
      assert.match(result.stderr, /Capture stopped/);
      return;
    }
    const folder = args[args.indexOf("--out") + 1];
    assert(folder);
    const out = join(root, folder);
    assert.equal(statSync(out).mode & 0o777, 0o700);
    for (const file of readdirSync(out))
      assert.equal(statSync(join(out, file)).mode & 0o777, 0o600);
    const read = (name: string) => readFileSync(join(out, name + ".json"), "utf8").trim();
    assert.equal(read("summary"), JSON.stringify(JSON.parse(result.stdout)));
    assert.partialDeepStrictEqual(JSON.parse(read("reservation")), { attempts: draws });
    if (args[0] === "--order-pilot" || args[0] === "--tradeoff-pilot") {
      assert.equal(existsSync(join(out, "partial.jsonl")), false);
      assert.partialDeepStrictEqual(JSON.parse(read("summary")), {
        attempts: draws,
        uncertain: 0,
        chargedNanoUsd: draws * 57500,
        result: digest(read("recording")),
      });
      assert.doesNotMatch(read("recording"), /failure|Tag:|fictional-smoke/);
    } else if (args[0] === "--stories-pilot") {
      assert.partialDeepStrictEqual(JSON.parse(read("summary")), {
        version: 2,
        attempts: 112,
        draws: 2,
        reservedNanoUsd: 20652800,
        chargedNanoUsd: 6440000,
        invalid: 0,
        timeouts: 0,
        transport: 0,
        result: digest(read("recording")),
      });
    } else {
      const arms =
        args[0] === "--live"
          ? ["deployed", "rubric"]
          : ["adaptive", "adaptiveMedium", "sonnet", "sonnetMedium"];
      for (const arm of arms) {
        assert.partialDeepStrictEqual(JSON.parse(read(arm + ".receipt")), {
          result: digest(read(arm + ".recording")),
        });
        assert.doesNotMatch(read(arm + ".recording"), /failure/);
      }
    }
  }
  const live = [
    "--live",
    manifestPath,
    "--out",
    "standard",
    "--arms",
    "deployed,rubric",
    "--draws",
    "3",
    "--max-usd",
    "0.10",
  ];
  run(live, 0, 0, false);
  run(live.with(3, "low").with(-1, "0.000001"), 2, 0);
  assert.equal(existsSync(join(root, "low", "reservation.json")), false);
  run(live, 2, 6);
  // Reusing a target must fail before another preflight.
  run(live, 0, 0);
  run(["--adaptive-pilot", manifestPath, "--out", "adaptive", "--max-usd", "1.00"], 4, 12);
  run(["--stories-pilot", "--out", "stories", "--max-usd", "0.10"], 56, 112);
  const positions = ["--order-pilot", "--out", "positions", "--max-usd", "0.10"];
  run(positions.with(-1, "0.11"), 0, 0);
  run(positions, 72, 72);
  run(positions, 0, 0);
  const tradeoffs = ["--tradeoff-pilot", "--out", "tradeoffs", "--max-usd", "0.10"];
  run(tradeoffs.with(-1, "0.11"), 0, 0);
  run(tradeoffs, 64, 64);
  run(tradeoffs, 0, 0);
  // Six standard draws, six Haiku and six Sonnet adaptive draws, 112 story, 72 order and 64 tradeoff draws.
  budget("--budget-status", {
    runs: 5,
    heldNanoUsd: 0,
    chargedNanoUsd: 260 * 57500 + 6 * 1150000,
  });
  const bad = join(root, "bad.json");
  writeFileSync(bad, JSON.stringify({ ...manifest(), sha256: "0".repeat(64) }), { mode: 0o600 });
  run(live.with(1, bad).with(3, "drift"), 0, 0);
  chmodSync(manifestPath, 0o644);
  run(live.with(3, "shared"), 0, 0);
  console.log(
    "Offline operator passed with fictional standard, adaptive, story, order and tradeoff receipts.",
  );
}

if (import.meta.main) smoke();
else fakeProvider();
