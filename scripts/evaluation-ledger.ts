import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { inWorktree } from "../src/lib/in-worktree.ts";

const limitNanoUsd = 150_000_000_000;
const runs =
  "CREATE TABLE runs(id TEXT PRIMARY KEY, maximum INTEGER NOT NULL, charged INTEGER) STRICT, WITHOUT ROWID";
const study = "CREATE TABLE study(seal TEXT NOT NULL) STRICT";

function checkDirectory(path: string) {
  const dir = dirname(path);
  const info = lstatSync(dir);
  if (
    path !== resolve(path) ||
    realpathSync(dir) !== dir ||
    !info.isDirectory() ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o7777) !== 0o700 ||
    inWorktree(dir)
  )
    throw Error("Use a private evaluation directory outside Git and Docker build directories");
}

function checkFile(path: string) {
  const info = lstatSync(path);
  if (
    !info.isFile() ||
    info.uid !== process.getuid?.() ||
    info.nlink !== 1 ||
    (info.mode & 0o7777) !== 0o600
  )
    throw Error("Expected a private evaluation file");
}

function checkAmount(id: string, amount: number, minimum: number) {
  if (
    typeof id !== "string" ||
    !/^[0-9a-f]{64}$/.test(id) ||
    !Number.isSafeInteger(amount) ||
    amount < minimum ||
    amount > limitNanoUsd
  )
    throw Error("Invalid evaluation run");
}

// Bind each spending state to this study, including every outstanding hold.
function snapshot(db: DatabaseSync, identity: Buffer) {
  const hash = createHash("sha256").update(identity);
  let heldNanoUsd = 0,
    chargedNanoUsd = 0,
    runs = 0;
  for (const { id, maximum, charged } of db.prepare("SELECT * FROM runs ORDER BY id").iterate()) {
    if (typeof id !== "string" || typeof maximum !== "number") throw Error("Invalid run data");
    checkAmount(id, maximum, 1);
    if (charged === null) heldNanoUsd += maximum;
    else {
      if (typeof charged !== "number" || charged > maximum) throw Error("Invalid charge");
      checkAmount(id, charged, 0);
      chargedNanoUsd += charged;
    }
    if (heldNanoUsd + chargedNanoUsd > limitNanoUsd) throw Error("Evaluation budget exceeded");
    hash.update(JSON.stringify([id, maximum, charged]));
    runs++;
  }
  const remainingNanoUsd = limitNanoUsd - heldNanoUsd - chargedNanoUsd;
  return {
    seal: hash.digest("hex"),
    status: { limitNanoUsd, heldNanoUsd, chargedNanoUsd, remainingNanoUsd, runs },
  };
}

function ledger(path: string, change?: "create" | ((db: DatabaseSync) => void)) {
  checkDirectory(path);
  const marker = path + ".identity";
  if (change === "create") {
    if (lstatSync(marker, { throwIfNoEntry: false })) throw Error("Study already exists");
    closeSync(openSync(path, "wx", 0o600));
    writeFileSync(marker, randomBytes(32), { flag: "wx", mode: 0o600, flush: true });
  }
  checkFile(path);
  checkFile(marker);
  // mode=rw also prevents SQLite from creating a file if the path disappears.
  const uri = pathToFileURL(path).href + (change ? "?mode=rw" : "?mode=ro");
  const db = new DatabaseSync(uri, { readOnly: !change, timeout: 5000 });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL");
    // Acquire the DB lock before reading the independently stored last seal.
    db.exec(change ? "BEGIN EXCLUSIVE" : "BEGIN");
    db.prepare("SELECT count(*) FROM sqlite_schema").get();
    const history = readFileSync(marker);
    if (history.length < 32 || history.length % 32) throw Error("Invalid study identity");
    const identity = history.subarray(0, 32);
    if (change === "create") {
      db.exec(runs);
      db.exec(study);
      db.exec("INSERT INTO study VALUES ('')");
    } else {
      const schema = db.prepare("SELECT sql FROM sqlite_schema ORDER BY name").all();
      if (schema.length !== 2 || schema[0]?.sql !== runs || schema[1]?.sql !== study)
        throw Error("Invalid evaluation ledger");
      const saved = db.prepare("SELECT seal FROM study").all();
      const current = snapshot(db, identity);
      if (
        saved.length !== 1 ||
        saved[0]?.seal !== current.seal ||
        history.subarray(-32).toString("hex") !== current.seal
      )
        throw Error("Evaluation ledger does not match study");
      if (!change) return current.status;
      change(db);
    }
    const next = snapshot(db, identity);
    db.prepare("UPDATE study SET seal = ?").run(next.seal);
    // A crash between the two writes or a one-file rollback stops the next
    // operator until reconciliation. Never reopen spending on a stale balance.
    appendFileSync(marker, Buffer.from(next.seal, "hex"), { flush: true });
    db.exec("COMMIT");
    return next.status;
  } finally {
    // Closing also rolls back an unsuccessful reservation or settlement.
    db.close();
  }
}

export function createLedger(path: string) {
  return ledger(path, "create");
}

export function budgetStatus(path: string) {
  return ledger(path);
}

export function reserveRun(path: string, id: string, maximum: number) {
  checkAmount(id, maximum, 1);
  return ledger(path, (db) => {
    db.prepare("INSERT INTO runs(id,maximum) VALUES (?,?)").run(id, maximum);
  });
}

export function settleRun(path: string, id: string, charged: number) {
  checkAmount(id, charged, 0);
  return ledger(path, (db) => {
    const update = db.prepare(
      "UPDATE runs SET charged=? WHERE id=? AND charged IS NULL AND maximum>=?",
    );
    if (update.run(charged, id, charged).changes !== 1)
      throw Error("No matching hold or charge exceeds reservation");
  });
}
