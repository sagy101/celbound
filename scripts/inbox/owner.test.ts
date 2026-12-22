import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { test, type TestContext } from "node:test";
import { hashPassphrase } from "../../src/lib/passphrase.ts";
import { createOwner } from "./owner.ts";

const origin = "https://owner.invalid";
const passphrase = "fictional owner phrase";
const hash = await hashPassphrase(passphrase);
const login = new URLSearchParams({ passphrase }).toString();

async function site(t: TestContext) {
  const id = randomUUID();
  const entries = [
    {
      id,
      json: JSON.stringify({ message: { issue: "progress", actual: "<b>Paper & Ink</b>" } }),
      received: Date.UTC(2026, 0, 1),
    },
  ];
  const handle = createOwner(origin, hash, {
    list: () => entries.slice(),
    remove(key) {
      if (entries[0]?.id !== key) return false;
      entries.pop();
      return true;
    },
  });
  const server = createServer((req, res) => {
    void handle(req, res).catch(() => res.writeHead(500).end());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + String(address.port);
  function send(
    path: string,
    body?: string,
    cookie = "",
    source = origin,
    type = "application/x-www-form-urlencoded",
  ) {
    return fetch(base + path, {
      redirect: "manual",
      headers: { cookie, origin: source, "Content-Type": type },
      ...(body !== undefined && { method: "POST", body }),
    });
  }
  async function signIn() {
    const response = await send("/login", login);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "/");
    const set = response.headers.get("set-cookie") ?? "";
    assert.match(set, /^__Host-/);
    for (const attribute of ["Path=/", "Secure", "HttpOnly", "SameSite=Strict", "Max-Age=900"]) {
      assert.ok(set.split("; ").includes(attribute));
    }
    assert.doesNotMatch(set, /Domain=/i);
    return set.split(";")[0] ?? "";
  }
  return { id, send, signIn };
}

void test("owner views escaped reports, deliberately deletes and signs out", async (t) => {
  const { id, send, signIn } = await site(t);
  const visitor = await send("/");
  assert.equal(visitor.headers.get("referrer-policy"), "same-origin");
  const form = await visitor.text();
  assert.match(form, /type="password"/);
  assert.ok(!form.includes(id));
  const bad = await send("/login", "passphrase=fictional-invalid");
  assert.equal(bad.status, 401);
  assert.equal(bad.headers.has("set-cookie"), false);
  assert.doesNotMatch(await bad.text(), /fictional-invalid/);
  const cookie = await signIn();
  const inbox = await (await send("/", undefined, cookie)).text();
  assert.match(inbox, /&lt;b&gt;Paper &amp; Ink&lt;\/b&gt;/);
  assert.doesNotMatch(inbox, /<b>Paper/);
  const report = inbox.slice(inbox.indexOf("</summary>"), inbox.indexOf("Delete report"));
  assert.ok(report.replace(/<[^>]+>/g, "").includes(id), "Full receipt visible before deletion");
  assert.equal((await send("/delete", "id=" + id, cookie)).status, 303);
  const empty = await (await send("/", undefined, cookie)).text();
  assert.ok(!empty.includes(id));
  assert.match(empty, /No reports/);
  const out = await send("/logout", "", cookie);
  assert.equal(out.status, 303);
  assert.match(out.headers.get("set-cookie") ?? "", /Max-Age=0/);
  assert.match(await (await send("/", undefined, cookie)).text(), /type="password"/);
});

void test("only current owner sessions can change the inbox using a same-origin form", async (t) => {
  const { id, send, signIn } = await site(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const body = "id=" + id;
  assert.equal((await send("/login", login, "", "")).status, 403);
  assert.equal((await send("/delete", body)).status, 403);
  const cookie = await signIn();
  assert.equal((await send("/delete", body, cookie, "https://other.invalid")).status, 403);
  assert.equal((await send("/logout", "", cookie, "null")).status, 403);
  assert.equal((await send("/delete", body, cookie, origin, "text/plain")).status, 415);
  assert.equal((await send("/delete", body + "&" + body, cookie)).status, 400);
  assert.equal((await send("/delete", undefined, cookie)).status, 404);
  assert.ok((await (await send("/", undefined, cookie)).text()).includes(id));
  t.mock.timers.tick(15 * 60_000);
  assert.equal((await send("/delete", body, cookie)).status, 403);
  assert.ok(!(await (await send("/", undefined, cookie)).text()).includes(id));
});

void test("bounds login attempts before expensive passphrase checks and recovers", async (t) => {
  const { send } = await site(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  for (let n = 0; n < 5; n++)
    assert.equal((await send("/login", "passphrase=fictional-invalid")).status, 401);
  assert.equal((await send("/login", login)).status, 429);
  t.mock.timers.tick(60_000);
  assert.equal((await send("/login", login)).status, 303);
});

void test("only one owner passphrase is checked at a time", async (t) => {
  const { send } = await site(t);
  const responses = await Promise.all([send("/login", login), send("/login", login)]);
  assert.deepEqual(
    responses.map(({ status }) => status).sort((a, b) => a - b),
    [303, 429],
  );
});
