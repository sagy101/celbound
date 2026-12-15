import { execFile } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { expect, it, onTestFinished } from "vitest";
import {
  budgetStatus,
  createLedger,
  reserveRun,
  settleRun,
} from "../../../../scripts/evaluation-ledger";

const limit = 150_000_000_000;
const a = "a".repeat(64);
const b = "b".repeat(64);
const c = "c".repeat(64);
const status = (held: number, charged: number, runs: number) => ({
  limitNanoUsd: limit,
  heldNanoUsd: held,
  chargedNanoUsd: charged,
  remainingNanoUsd: limit - held - charged,
  runs,
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "study-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  return { root, file: join(root, "study #1.sqlite") };
}

it("holds interrupted runs across reruns and releases only a confirmed remainder", () => {
  const { file } = fixture();
  expect(createLedger(file)).toEqual(status(0, 0, 0));
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(reserveRun(file, a, limit - 2)).toEqual(status(limit - 2, 0, 1));
  expect(reserveRun(file, b, 2)).toEqual(status(limit, 0, 2));
  expect(() => reserveRun(file, c, 1)).toThrow();
  expect(() => reserveRun(file, b, 1)).toThrow();
  expect(() => settleRun(file, c, 0)).toThrow();
  expect(() => settleRun(file, b, 3)).toThrow();
  expect(budgetStatus(file)).toEqual(status(limit, 0, 2));
  expect(settleRun(file, b, 1)).toEqual(status(limit - 2, 1, 2));
  expect(() => reserveRun(file, b, 1)).toThrow();
  expect(() => settleRun(file, b, 0)).toThrow();
  expect(() => reserveRun(file, c, 2)).toThrow();
  expect(reserveRun(file, c, 1)).toEqual(status(limit - 1, 1, 3));
  expect(settleRun(file, c, 0)).toEqual(status(limit - 2, 1, 3));
  expect(settleRun(file, a, limit - 2)).toEqual(status(0, limit - 1, 3));
  expect(() => createLedger(file)).toThrow();
  expect(budgetStatus(file)).toEqual(status(0, limit - 1, 3));
});

it("refuses invalid identifiers and amounts without changing a hold", () => {
  const { file } = fixture();
  createLedger(file);
  reserveRun(file, a, 4);
  for (const bad of ["", "private input", a + "0", "G".repeat(64), a + "\n"]) {
    expect(() => reserveRun(file, bad, 1)).toThrow();
    expect(() => settleRun(file, bad, 1)).toThrow();
  }
  expect(() => reserveRun(file, b, 0)).toThrow();
  for (const bad of [-1, 1.5, NaN, Infinity, limit + 1]) {
    expect(() => reserveRun(file, b, bad)).toThrow();
    expect(() => settleRun(file, a, bad)).toThrow();
  }
  expect(budgetStatus(file)).toEqual(status(4, 0, 1));
  expect(readFileSync(file).includes("private input")).toBe(false);
});

it("requires a private directory outside Git and refuses shared or linked storage", () => {
  const { root, file } = fixture();
  chmodSync(root, 0o750);
  expect(() => createLedger(file)).toThrow();
  chmodSync(root, 0o700);
  const git = join(root, ".git");
  writeFileSync(git, "gitdir: elsewhere");
  expect(() => createLedger(file)).toThrow();
  unlinkSync(git);
  createLedger(file);
  chmodSync(file, 0o640);
  expect(() => budgetStatus(file)).toThrow();
  chmodSync(file, 0o600);
  const other = join(root, "alias");
  linkSync(file, other);
  expect(() => reserveRun(file, a, 1)).toThrow();
  unlinkSync(other);
  symlinkSync(file, other);
  expect(() => budgetStatus(other)).toThrow();
  chmodSync(root, 0o755);
  expect(() => reserveRun(file, a, 1)).toThrow();
});

it("never initializes a missing ledger or accepts another study in its place", () => {
  const { file } = fixture();
  const other = fixture().file;
  const missing = () => {
    expect(() => budgetStatus(file)).toThrow();
    expect(() => reserveRun(file, b, 1)).toThrow();
    expect(() => settleRun(file, a, 0)).toThrow();
    expect(existsSync(file)).toBe(false);
  };
  missing();
  createLedger(file);
  reserveRun(file, a, limit);
  unlinkSync(file);
  missing();
  expect(() => createLedger(file)).toThrow();
  expect(existsSync(file)).toBe(false);
  createLedger(other);
  symlinkSync(other, file);
  expect(() => budgetStatus(file)).toThrow();
  unlinkSync(file);
  copyFileSync(other, file);
  expect(() => reserveRun(file, b, 1)).toThrow();
  expect(() => budgetStatus(file)).toThrow();
  expect(budgetStatus(other)).toEqual(status(0, 0, 0));
});

it("moves a closed study with its private identity and refuses a linked replacement", () => {
  const { file } = fixture();
  createLedger(file);
  reserveRun(file, a, 5);
  reserveRun(file, b, 4);
  settleRun(file, a, 3);
  const target = fixture().file;
  const marker = target + ".identity";
  copyFileSync(file, target);
  expect(() => budgetStatus(target)).toThrow();
  copyFileSync(file + ".identity", marker);
  expect(statSync(marker).mode & 0o777).toBe(0o600);
  expect(budgetStatus(target)).toEqual(status(4, 3, 2));
  unlinkSync(target);
  symlinkSync(file, target);
  expect(() => settleRun(target, b, 0)).toThrow();
  unlinkSync(target);
  copyFileSync(file, target);
  unlinkSync(marker);
  symlinkSync(file + ".identity", marker);
  expect(() => reserveRun(target, c, 1)).toThrow();
  expect(budgetStatus(file)).toEqual(status(4, 3, 2));
});

it("rejects a corrupt or emptied study before another run can spend", () => {
  const { file } = fixture();
  createLedger(file);
  reserveRun(file, a, limit);
  const db = new DatabaseSync(file);
  try {
    db.exec("DELETE FROM runs");
  } finally {
    db.close();
  }
  expect(() => reserveRun(file, b, 1)).toThrow();
  writeFileSync(file, "");
  expect(() => budgetStatus(file)).toThrow();
  expect(() => reserveRun(file, b, 1)).toThrow();
});

it("serializes independent workers competing for the last billionth of a dollar", async () => {
  const { file } = fixture();
  createLedger(file);
  reserveRun(file, a, limit - 1);
  const worker = `
    import { reserveRun } from "./scripts/evaluation-ledger.ts";
    try {
      reserveRun(process.argv[1], process.argv[2], 1);
      console.log("reserved");
    } catch (error) {
      if (error.message !== "Evaluation budget exceeded") throw error;
      console.log("blocked");
    }`;
  const results = await Promise.all(
    Array.from("123456", async (digit) => {
      const args = ["--input-type=module", "-e", worker, file, digit.repeat(64)];
      const { stdout } = await promisify(execFile)(process.execPath, args, {
        env: {},
        timeout: 10000,
      });
      return stdout.trim();
    }),
  );
  expect(results.filter((r) => r === "reserved")).toHaveLength(1);
  expect(results.filter((r) => r === "blocked")).toHaveLength(5);
  expect(budgetStatus(file)).toEqual(status(limit, 0, 2));
}, 15000);

it("stops before reusing money after either study file rolls back independently", () => {
  for (const restore of ["database", "marker"]) {
    const { file } = fixture();
    createLedger(file);
    const selected = restore === "database" ? file : file + ".identity";
    const stale = readFileSync(selected);
    reserveRun(file, a, limit);
    settleRun(file, a, limit);
    writeFileSync(selected, stale);
    expect(() => budgetStatus(file)).toThrow();
    expect(() => reserveRun(file, b, 1)).toThrow();
  }
});
