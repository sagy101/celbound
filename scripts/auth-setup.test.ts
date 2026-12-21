import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { verifyPassphrase } from "../src/lib/passphrase.ts";

void test("Railway setup passes credentials on stdin and keeps the owner's passphrase private", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "tracktv-bootstrap-"));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  // Substitute only the external Railway command. Validate argv and save stdin to inspect the exchange.
  writeFileSync(
    join(dir, "railway"),
    [
      "#!/bin/sh",
      'case "$*" in',
      '  "variable set --project test-project --environment test --service tracktv --skip-deploys --stdin APP_PASSPHRASE_HASH") cat > token-hash ;;',
      '  "variable set --project test-project --environment test --service tracktv --skip-deploys --stdin SESSION_SECRET") cat > session-secret ;;',
      "  *) exit 2 ;;",
      "esac",
    ].join("\n"),
    { mode: 0o700 },
  );
  const result = spawnSync(
    process.execPath,
    [resolve("scripts/auth-setup.ts"), "test-project", "test", "tracktv"],
    {
      cwd: dir,
      env: { ...process.env, XDG_CONFIG_HOME: dir, PATH: dir + ":" + String(process.env.PATH) },
      encoding: "utf8",
      timeout: 10000,
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0);
  const [name] = readdirSync(join(dir, "tracktv"));
  assert.ok(name);
  const owner = join(dir, "tracktv", name);
  assert.equal(statSync(owner).mode & 0o777, 0o600);
  const pass = readFileSync(owner, "utf8").trim();
  const hash = readFileSync(join(dir, "token-hash"), "utf8");
  const secret = readFileSync(join(dir, "session-secret"), "utf8");
  assert.ok(await verifyPassphrase(pass, hash));
  assert.ok(/^[0-9a-f]{64}$/.test(secret));
  for (const value of [pass, hash, secret])
    assert.ok(!(result.stdout + result.stderr).includes(value));
});

void test("the smoke helper creates a new private env file without reading it as a Node flag", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "tracktv-smoke-"));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const file = join(dir, "smoke.env");
  const result = spawnSync(process.execPath, ["scripts/test-auth-config.ts", "--write-env", file], {
    timeout: 10000,
    encoding: "utf8",
  });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const fields = readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((row) => row.split("=")[0]);
  assert.deepEqual(fields, ["APP_PASSPHRASE_HASH", "SESSION_SECRET"]);
});

void test("first-install help explains Compose settings without starting setup", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "celbound-help-"));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const result = spawnSync("bash", [resolve("scripts/first-install.sh"), "--help"], {
    cwd: dir,
    env: {},
    encoding: "utf8",
    timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /COMPOSE_PROJECT_NAME/);
  assert.match(result.stdout, /CELBOUND_PORT/);
  assert.match(result.stdout, /CELBOUND_ENV/);
  assert.match(result.stdout, /docs\/compose\.md/);
  assert.deepEqual(readdirSync(dir), []);
});

void test("instance setup keeps a fresh usable pair outside source and never replaces it", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "celbound-setup-"));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const run = (path: string) =>
    spawnSync(process.execPath, [resolve("scripts/auth-setup.ts"), "--instance", path], {
      cwd: dir,
      env: { HOME: dir },
      encoding: "utf8",
      timeout: 10000,
    });

  const config = join(dir, "private");
  const file = join(config, "instance.env");
  const result = run(file);
  assert.equal(result.status, 0);
  const owner = readdirSync(config).find((name) => /^owner-[a-f0-9]+\.txt$/.test(name));
  assert.ok(owner);
  const path = join(config, owner);
  assert.ok(result.stdout.includes(path));
  for (const target of [path, file]) assert.equal(statSync(target).mode & 0o777, 0o600);
  const passphrase = readFileSync(path, "utf8").trim();
  const contents = readFileSync(file, "utf8");
  const [hashLine, secretLine, trailing] = contents.split("\n");
  assert.equal(contents.split("\n").length, 3);
  assert.equal(trailing, "");
  assert.ok(hashLine);
  assert.ok(hashLine.startsWith("APP_PASSPHRASE_HASH="));
  const hash = hashLine.slice("APP_PASSPHRASE_HASH=".length);
  const secret = secretLine?.match(/^SESSION_SECRET=([a-f0-9]{64})$/)?.[1];
  assert.ok(secret);
  assert.ok(await verifyPassphrase(passphrase, hash));
  assert.ok(!contents.includes(passphrase));
  for (const value of [passphrase, hash, secret])
    assert.ok(!(result.stdout + result.stderr).includes(value));

  assert.equal(run(file).status, 1);
  assert.ok(readFileSync(file, "utf8") === contents);
  assert.equal(readdirSync(config).length, 2);
  assert.equal(run("relative.env").status, 1);
  const checkout = join(dir, "checkout");
  mkdirSync(checkout);
  writeFileSync(join(checkout, ".git"), "gitdir: ../metadata\n");
  const alias = join(dir, "alias");
  symlinkSync(checkout, alias);
  const refused = run(join(alias, "nested", "instance.env"));
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /outside Git/);
  assert.deepEqual(readdirSync(checkout), [".git"]);
});

void test("an extracted release keeps credentials out of its Docker build context without Git", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "celbound-release-"));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(join(dir, "scripts"));
  mkdirSync(join(dir, "src/lib"), { recursive: true });
  for (const path of ["scripts/auth-setup.ts", "src/lib/in-worktree.ts", "src/lib/passphrase.ts"])
    copyFileSync(path, join(dir, path));
  const result = spawnSync(
    process.execPath,
    ["scripts/auth-setup.ts", "--instance", join(dir, "instance.env")],
    {
      cwd: dir,
      env: { HOME: dir },
      encoding: "utf8",
      timeout: 10000,
    },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /outside Git and the release directory/);
  assert.deepEqual(readdirSync(dir).sort(), ["scripts", "src"]);
});

// 16 bytes interrupt the owner file. At 64 bytes only the second write fails.
for (const limit of ["16", "64"]) {
  void test(
    `a ${limit}-byte write limit leaves no usable instance credentials`,
    { skip: process.platform !== "linux" },
    (t) => {
      const dir = mkdtempSync(join(tmpdir(), "celbound-write-"));
      t.after(() => {
        rmSync(dir, { recursive: true, force: true });
      });
      const file = join(dir, "instance.env");
      const result = spawnSync(
        "bash",
        [
          "-c",
          `trap "" XFSZ; exec prlimit --fsize=${limit} "$@"`,
          "_",
          process.execPath,
          resolve("scripts/auth-setup.ts"),
          "--instance",
          file,
        ],
        { cwd: dir, env: { HOME: dir, PATH: "/usr/bin:/bin" }, encoding: "utf8", timeout: 10000 },
      );
      assert.equal(result.status, 1);
      assert.ok(result.stderr.includes("EFBIG"));
      for (const name of readdirSync(dir)) {
        const leftover = statSync(join(dir, name));
        assert.equal(leftover.size, 0);
        assert.equal(leftover.mode & 0o777, 0o600);
      }
      assert.ok(result.stderr.includes("retry in a new directory"));
      assert.ok(!result.stdout);
    },
  );
}
