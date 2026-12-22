import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { createStore } from "./store.ts";

const lifetime = 30 * 86_400_000;
const body = '{"detail":"A fictional observation"}';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "inbox-"));
  const path = join(dir, "inbox.sqlite");
  let clock = Date.UTC(2026, 1, 1);
  const open = () => createStore(path, () => clock);
  let store = open();
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    get store() {
      return store;
    },
    path,
    start: clock,
    advance(ms: number) {
      clock += ms;
    },
    restart() {
      store.close();
      store = open();
    },
  };
}

void test("retries after restart retain the reviewed bytes and original expiry", (t) => {
  const f = fixture(t);
  assert.equal(statSync(f.path).mode & 0o077, 0);
  const id = randomUUID();
  assert.equal(f.store.save(id, body), "created");
  f.advance(lifetime - 1);
  f.restart();
  assert.equal(f.store.save(id, body), "duplicate");
  assert.equal(f.store.save(id, "{}"), "conflict");
  assert.deepEqual(f.store.list(), [{ id, json: body, received: f.start }]);
  f.advance(1);
  assert.deepEqual(f.store.list(), []);
  assert.ok(!readFileSync(f.path).includes(body));
});

void test("accepts exactly 16 KiB, measured as UTF-8 rather than character count", (t) => {
  const { store } = fixture(t);
  const exact = JSON.stringify("é".repeat(8191));
  assert.equal(Buffer.byteLength(exact), 16384);
  assert.equal(store.save(randomUUID(), exact), "created");
  assert.equal(store.save(randomUUID(), exact + " "), "full");
  assert.equal(store.list().length, 1);
});

void test("at capacity retries still work and deleting a single report frees one place", (t) => {
  const f = fixture(t);
  const id = randomUUID();
  assert.equal(f.store.save(id, body), "created");
  f.advance(1);
  for (let n = 1; n < 250; n++) assert.equal(f.store.save(randomUUID(), "{}"), "created");
  const next = randomUUID();
  assert.equal(f.store.save(next, "{}"), "full");
  assert.equal(f.store.save(id, body), "duplicate");
  assert.equal(f.store.save(id, "{}"), "conflict");
  assert.equal(f.store.remove(id), true);
  assert.equal(f.store.remove(id), false);
  assert.ok(!readFileSync(f.path).includes(body));
  assert.equal(f.store.save(next, "{}"), "created");
  f.restart();
  assert.equal(f.store.list().length, 250);
  f.advance(lifetime);
  assert.equal(f.store.save(randomUUID(), body), "created");
  assert.equal(f.store.list().length, 1);
});

for (const operation of ["startup", "purge", "remove", "save"] as const) {
  void test(operation + " deletes expired bytes and leaves younger receipts intact", (t) => {
    const f = fixture(t);
    const old = randomUUID();
    const recent = randomUUID();
    f.store.save(old, body);
    f.advance(1);
    f.store.save(recent, "{}");
    f.advance(lifetime - 1);
    if (operation === "startup") f.restart();
    if (operation === "purge") f.store.purge();
    if (operation === "remove") assert.equal(f.store.remove(old), false);
    if (operation === "save") assert.equal(f.store.save(recent, "{}"), "duplicate");
    assert.ok(!readFileSync(f.path).includes(body));
    assert.deepEqual(f.store.list(), [{ id: recent, json: "{}", received: f.start + 1 }]);
  });
}

void test("refuses to initialize inside an unrelated database", (t) => {
  const f = fixture(t);
  const foreign = join(f.path, "..", "other.sqlite");
  const db = new DatabaseSync(foreign);
  db.exec("CREATE TABLE other(value TEXT)");
  db.close();
  const before = readFileSync(foreign);
  assert.throws(() => createStore(foreign), /Unexpected inbox database/);
  assert.deepEqual(readFileSync(foreign), before);
});

void test("a rejected insertion rolls back and leaves the next receipt writable", (t) => {
  const { store } = fixture(t);
  const id = randomUUID();
  assert.throws(() => store.save(id, "{"));
  assert.equal(store.save(id, body), "created");
  assert.equal(store.save(id, body + " "), "conflict");
});

void test("independent connections agree on a retry and deletion", (t) => {
  const f = fixture(t);
  const second = createStore(f.path, () => f.start);
  const id = randomUUID();
  try {
    assert.equal(f.store.save(id, body), "created");
    assert.equal(second.save(id, body), "duplicate");
    assert.equal(second.remove(id), true);
    assert.deepEqual(f.store.list(), []);
  } finally {
    second.close();
  }
});
