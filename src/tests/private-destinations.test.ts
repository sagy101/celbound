import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { outputDirectory } from "../integrations/myepisodes/private-files";

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "private-destination-"));
  onTestFinished(() => {
    rmSync(home, { force: true, recursive: true });
  });
  const checkout = join(home, "checkout");
  mkdirSync(checkout);
  writeFileSync(join(checkout, ".git"), "gitdir: ../metadata\n");
  const setup = (xdg: string) =>
    spawnSync(process.execPath, [resolve("scripts/auth-setup.ts"), "--local"], {
      cwd: checkout,
      env: { HOME: home, XDG_CONFIG_HOME: xdg },
      encoding: "utf8",
      timeout: 10000,
    });
  return { home, checkout, setup };
}

it.each(["", "relative"])("uses the private home for invalid XDG_CONFIG_HOME %j", (xdg) => {
  const { home, checkout, setup } = fixture();
  const result = setup(xdg);
  expect(result.status).toBe(0);
  expect(readdirSync(checkout).sort()).toEqual([".env", ".git"]);
  const directory = join(home, ".config", "tracktv");
  const [owner] = readdirSync(directory);
  if (!owner) throw Error("Missing owner file");
  expect(statSync(join(directory, owner)).mode & 0o777).toBe(0o600);
});

it.each(["direct", "ancestor", "leaf"])("rejects owner output in a worktree (%s)", (path) => {
  const { home, checkout, setup } = fixture();
  const nested = join(checkout, "nested");
  mkdirSync(nested);
  const alias = join(home, "alias");
  if (path === "ancestor") symlinkSync(nested, alias);
  if (path === "leaf") symlinkSync(nested, join(home, "tracktv"));
  const root = path === "leaf" ? home : join(path === "direct" ? checkout : alias, "config");
  const result = setup(root);
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/outside Git/);
  expect(readdirSync(checkout).sort()).toEqual([".git", "nested"]);
  expect(readdirSync(nested)).toEqual([]);
});

it("rejects exports inside another checkout and a linked worktree alias", () => {
  const { home, checkout } = fixture();
  const repo = join(home, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  const nested = join(checkout, "nested");
  mkdirSync(nested);
  const alias = join(home, "alias");
  symlinkSync(nested, alias);
  for (const parent of [repo, checkout, alias]) {
    expect(() => outputDirectory(join(parent, "history"))).toThrow(/outside/);
  }
});

it("rejects the snapshot destination before reading a key or reaching a provider", () => {
  const { home, checkout } = fixture();
  const out = join(checkout, "history");
  const args = [resolve("scripts/snapshot-myepisodes.ts"), "--out", out];
  const result = spawnSync(process.execPath, args, {
    cwd: home,
    env: { HOME: home },
    encoding: "utf8",
    timeout: 10000,
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/outside/);
  expect(existsSync(out)).toBe(false);
});

it("keeps fictional ranking publications out of a configured pilot directory", () => {
  const { home } = fixture();
  const pilot = join(home, "pilot");
  mkdirSync(pilot, { mode: 0o700 });
  const child = spawnSync(
    process.execPath,
    [
      "node_modules/vitest/vitest.mjs",
      "run",
      "--project",
      "unit",
      "--maxWorkers=1",
      "--no-cache",
      "src/tests/discover-environment.test.ts",
      "src/features/discover/model-ranking.int.test.ts",
    ],
    {
      env: {
        HOME: home,
        TMPDIR: home,
        DISCOVER_MEASUREMENT: "1",
        DISCOVER_ARCHIVE_MEASUREMENT: "1",
        DISCOVER_PILOT_DIR: pilot,
        DISCOVER_PILOT_FAMILIES: join(home, "families.json"),
      },
      encoding: "utf8",
      timeout: 15000,
    },
  );
  expect.soft(readdirSync(pilot)).toEqual([]);
  expect(child.status, child.error?.message ?? child.stdout + child.stderr).toBe(0);
}, 20000);
