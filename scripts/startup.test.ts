import { randomBytes } from "node:crypto";
import { openDatabase } from "../src/db/client.ts";
import { hashPassphrase } from "../src/lib/passphrase.ts";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test, type TestContext } from "node:test";
import Database from "better-sqlite3";

const localServer = { NITRO_HOST: "127.0.0.1", NITRO_PORT: "0" };

void test("production server exits before listening if DATA_DIR is missing", () => {
  const result = spawnSync(process.execPath, [".output/server/index.mjs"], {
    env: localServer,
    encoding: "utf8",
    timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ConfigurationError: .*DATA_DIR/);
  assert.doesNotMatch(result.stdout, /Listening on/i);
});

async function checkStandalone(t: TestContext, configured: boolean) {
  const scratch = mkdtempSync(join(tmpdir(), "tracktv-startup-"));
  t.after(() => {
    rmSync(scratch, { recursive: true, force: true });
  });
  const output = join(scratch, ".output");
  const dataDir = join(scratch, "data");
  cpSync(".output", output, { recursive: true });
  if (configured) {
    const seed = openDatabase(dataDir);
    try {
      seed.$client
        .prepare("INSERT INTO kv(key,value) VALUES(?,?)")
        .run("jobs.metadata-refresh", JSON.stringify({ owner: "stopped-worker", expiresAt: 0 }));
    } finally {
      seed.$client.close();
    }
  }

  // A developer's deployment settings must not reach the disposable server.
  const previous = process.env.APP_VERSION;
  process.env.APP_VERSION = "sentinel-deployment";
  t.after(() => {
    if (previous === undefined) Reflect.deleteProperty(process.env, "APP_VERSION");
    else process.env.APP_VERSION = previous;
  });
  const server = spawn(process.execPath, ["./server/index.mjs"], {
    cwd: output,
    env: {
      ...localServer,
      DATA_DIR: dataDir,
      TMDB_API_TOKEN: configured ? "fixture-token" : "",
      SESSION_SECRET: randomBytes(32).toString("hex"),
      APP_PASSPHRASE_HASH: await hashPassphrase(randomBytes(24).toString("base64url")),
    },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 10000,
  });
  const closed = once(server, "close");
  let stderr = "";
  server.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });

  try {
    let address: string | undefined;
    const stdout = createInterface({ input: server.stdout });
    for await (const line of stdout) {
      address = /Listening on: (http:\/\/127\.0\.0\.1:\d+)/.exec(line)?.[1];
      if (address) break;
    }
    if (!address) {
      await closed;
      assert.fail(`Preview exited before listening.\n${stderr}`);
    }

    const response = await fetch(new URL("/health", address), {
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200);
    const health = await response.text();
    assert.match(health, /"status":"ok"/);
    assert.doesNotMatch(health, /sentinel-deployment/);
    const db = new Database(join(dataDir, "tracktv.sqlite"), {
      readonly: true,
      fileMustExist: true,
    });
    try {
      assert.deepEqual(db.prepare("SELECT key, value FROM kv").all(), []);
    } finally {
      db.close();
    }
  } finally {
    server.kill();
    await closed;
  }
}

void test("standalone preview migrates a fresh database before serving health", (t) =>
  checkStandalone(t, false));
void test("standalone server claims and releases an abandoned metadata lease on boot", (t) =>
  checkStandalone(t, true));

void test("production server refuses missing authentication configuration before listening", (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "tracktv-no-auth-"));
  t.after(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });
  const result = spawnSync(process.execPath, [".output/server/index.mjs"], {
    env: { ...localServer, DATA_DIR: dataDir },
    encoding: "utf8",
    timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ConfigurationError: .*APP_PASSPHRASE_HASH.*SESSION_SECRET/);
  assert.doesNotMatch(result.stdout, /Listening on/i);
});
