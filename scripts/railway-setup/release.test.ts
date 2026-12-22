import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { healthy, identify, withRelease } from "./release.ts";

function temporary(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "celbound-release-test-"));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

void test("help and guided commands disclose alpha status before installing dependencies", (t) => {
  const root = temporary(t);
  for (const file of [
    "package.json",
    "scripts/railway-setup.ts",
    "scripts/railway-setup/release.ts",
    "src/features/updates/releases.ts",
  ]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(file, join(root, file));
  }
  const run = (arg: string) =>
    spawnSync(process.execPath, ["scripts/railway-setup.ts", arg], {
      cwd: root,
      env: { PATH: process.env.PATH, HOME: root },
      encoding: "utf8",
      timeout: 5000,
    });
  const help = run("--help");
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /preview/);
  assert.match(help.stdout, /alpha/i);
  assert.match(help.stdout, /manual/i);
  for (const mode of ["preview", "install", "upgrade", "backup"]) {
    const missing = run(mode);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /alpha[\s\S]*interactive terminal/i);
  }
  assert.ok(!existsSync(join(root, "node_modules")));
});

void test("uploads only a clean tagged git archive, excluding private untracked files", async (t) => {
  if (!existsSync(".git")) {
    t.skip("A source archive lacks Git history.");
    return;
  }
  const root = temporary(t);
  const git = (...args: string[]) =>
    execFileSync("git", ["--no-pager", ...args], { cwd: root, timeout: 15000, encoding: "utf8" });
  git("clone", "--quiet", "--no-hardlinks", "--no-tags", process.cwd(), ".");
  assert.throws(() => identify(root));
  git("tag", "v1.0.0-rc.10");
  const release = identify(root);
  for (const file of ["owner-canary.txt", ".env", "untracked.txt"])
    writeFileSync(join(root, file), "canary");
  const upload = await withRelease(root, release.source, (dir) => {
    for (const file of ["owner-canary.txt", ".env", "untracked.txt", ".git"])
      assert.ok(!existsSync(join(dir, file)));
    assert.ok(existsSync(join(dir, "Dockerfile")));
    return Promise.resolve(dir);
  });
  assert.ok(!existsSync(upload));
  writeFileSync(join(root, "Dockerfile"), "changed");
  assert.throws(() => identify(root));
});

void test("health requires a matching version, readiness and valid JSON", async () => {
  const version = "v1.0.0-rc.10";
  for (const [body, expected] of new Map([
    ["invalid", false],
    [JSON.stringify({ status: "ok", version: "older" }), false],
    [JSON.stringify({ status: "failed", version }), false],
    [JSON.stringify({ status: "ok", version }), true],
  ])) {
    assert.equal(
      await healthy("data:application/json," + encodeURIComponent(body), version, 1),
      expected,
    );
  }
});
