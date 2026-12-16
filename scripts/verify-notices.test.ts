import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

const verifier = join(import.meta.dirname, "verify-notices.ts");
const index = "THIRD-PARTY-NOTICES.md";

function copyNotices(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "notices-"));
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
  for (const file of [index, "licenses", "SHA256SUMS"]) {
    cpSync(file, join(root, file), { recursive: true });
  }
  return root;
}

function verify(cwd: string, expected: number) {
  const { status, stderr } = spawnSync(process.execPath, [verifier], { cwd, encoding: "utf8" });
  assert.equal(status, expected, stderr);
}

void test("the standalone notice bundle matches the source manifest", (t) => {
  verify(copyNotices(t), 0);
});

void test("rejects edited notice text", (t) => {
  const root = copyNotices(t);
  writeFileSync(join(root, index), "edited");
  verify(root, 1);
});

void test("rejects a missing index", (t) => {
  const root = copyNotices(t);
  rmSync(join(root, index));
  verify(root, 1);
});

void test("rejects an unlisted license", (t) => {
  const root = copyNotices(t);
  writeFileSync(join(root, "licenses", "extra.txt"), "extra");
  verify(root, 1);
});

for (const file of [index, "SHA256SUMS", "licenses"]) {
  void test("rejects a symlink in place of " + file, (t) => {
    const root = copyNotices(t);
    const path = join(root, file);
    renameSync(path, path + ".original");
    symlinkSync(path + ".original", path, file === "licenses" ? "dir" : "file");
    verify(root, 1);
  });
}

const manifest = readFileSync("SHA256SUMS", "utf8");
const rest = manifest.slice(manifest.indexOf("\n") + 1);
const damaged = {
  omitted: rest,
  malformed: "x" + manifest.slice(1),
  duplicate: rest.slice(0, rest.indexOf("\n") + 1) + rest,
};
for (const [problem, contents] of Object.entries(damaged)) {
  void test("rejects a manifest with one " + problem + " row", (t) => {
    const root = copyNotices(t);
    writeFileSync(join(root, "SHA256SUMS"), contents);
    verify(root, 1);
  });
}

void test("Railway can build the image using only supported cache mounts", () => {
  const dockerfile = readFileSync("Dockerfile", "utf8").replace(/\\\r?\n/gu, " ");
  for (const [, options] of dockerfile.matchAll(/--mount=([^\s]+)/gu)) {
    assert.ok(options);
    assert.ok(options.split(",").includes("type=cache"), "Unsupported Railway mount " + options);
  }
});
