// Run after pnpm build:inbox. Only the standalone bundle ships to the receiver.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, mkdtempDisposableSync, statSync } from "node:fs";
import { request, type IncomingHttpHeaders, type OutgoingHttpHeaders } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { hashPassphrase } from "../../src/lib/passphrase.ts";

const host = "127.0.0.1";
const origin = "https://inbox.invalid";
const passphrase = randomBytes(32).toString("base64url");
const hash = await hashPassphrase(passphrase);
const id = randomUUID();
const path = "/v1/reports/" + id;
const body = JSON.stringify(
  {
    version: 1,
    message: { issue: "general", expected: "Paper Moon", actual: "Ink Moon", comment: "" },
  },
  null,
  2,
);
using scratch = mkdtempDisposableSync(join(tmpdir(), "celbound-inbox-"));
const data = join(scratch.path, "data");
copyFileSync("dist/inbox/server.mjs", join(scratch.path, "server.mjs"));

// The receiver requires a positive port. Ask the OS for a fresh one on each restart.
async function availablePort() {
  const probe = createServer().listen(0, host);
  await once(probe, "listening");
  const address = probe.address();
  probe.close();
  await once(probe, "close");
  assert.ok(address && typeof address !== "string");
  return address.port;
}

interface Reply {
  status: number | undefined;
  headers: IncomingHttpHeaders;
  text: string;
}

function client(port: number) {
  return (path: string, method = "GET", headers: OutgoingHttpHeaders = {}, body = "") =>
    new Promise<Reply>((resolve, reject) => {
      const req = request(
        {
          hostname: host,
          port,
          path,
          method,
          headers: { Host: "inbox.invalid", ...headers },
          agent: false,
          signal: AbortSignal.timeout(4000),
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8").on("data", (chunk: string) => {
            text += chunk;
          });
          res.on("error", reject);
          res.on("end", () => {
            resolve({ status: res.statusCode, headers: res.headers, text });
          });
        },
      );
      req.on("error", reject);
      req.end(body);
    });
}
type Send = ReturnType<typeof client>;

async function waitForHealth(child: ChildProcess, send: Send) {
  const deadline = Date.now() + 5000;
  for (;;) {
    assert.ok(child.exitCode === null && !child.signalCode, "Receiver exited before startup");
    try {
      const health = await send("/health");
      assert.equal(health.status, 200);
      assert.deepEqual(JSON.parse(health.text), { status: "ok" });
      return;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ECONNREFUSED"))
        throw error;
      assert.ok(Date.now() < deadline, "Receiver startup timed out");
      await delay(50);
    }
  }
}

async function withReceiver(check: (send: Send) => Promise<void>) {
  const port = await availablePort();
  const send = client(port);
  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: scratch.path,
    stdio: "ignore",
    env: {
      HOST: host,
      PORT: String(port),
      INBOX_ORIGIN: origin,
      INBOX_PASSPHRASE_HASH: hash,
      INBOX_DATA_DIR: data,
    },
  });
  const closed = once(child, "close");
  try {
    await waitForHealth(child, send);
    assert.ok(statSync(join(data, "inbox.sqlite")).size > 0);
    assert.ok(child.exitCode === null && !child.signalCode, "Receiver failed to bind");
    await check(send);
  } finally {
    child.kill();
    const grace = setTimeout(() => child.kill("SIGKILL"), 3000);
    await closed;
    clearTimeout(grace);
    assert.equal(child.exitCode, 0, "Receiver did not exit cleanly");
  }
}

const reader = { Origin: "https://reader.invalid" };

async function submit(send: Send, expected: number, json = body) {
  const response = await send(
    path,
    "POST",
    { ...reader, "Content-Type": "application/json" },
    json,
  );
  assert.equal(response.status, expected);
  assert.equal(response.headers["access-control-allow-origin"], "*");
  assert.equal(response.headers["access-control-allow-credentials"], undefined);
  if (expected < 300) assert.deepEqual(JSON.parse(response.text), { receipt: id });
  else assert.ok(!response.text.includes("Ink Moon"));
}

async function form(send: Send, path: string, fields: Record<string, string>, cookie = "") {
  const response = await send(
    path,
    "POST",
    { Origin: origin, Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded" },
    new URLSearchParams(fields).toString(),
  );
  assert.equal(response.status, 303, path);
  assert.equal(response.headers.location, "/");
  return response.headers;
}

async function owner(send: Send, present: boolean) {
  const headers = await form(send, "/login", { passphrase });
  const session = headers["set-cookie"]?.[0] ?? "";
  assert.ok(session.includes("; Secure") && session.includes("; HttpOnly"), "Unprotected session");
  const cookie = session.split(";")[0];
  assert.ok(cookie, "Owner session missing");
  const page = await send("/", "GET", { Cookie: cookie });
  assert.equal(page.status, 200);
  assert.match(page.text, /\/logout/);
  assert.equal(page.text.includes(id), present, "Unexpected receipt after restart");
  assert.equal(page.text.includes(body.replaceAll('"', "&quot;")), present);
  assert.equal(page.text.split("/delete").length - 1, present ? 1 : 0);
  return cookie;
}

await withReceiver(async (send) => {
  const options = await send(path, "OPTIONS", {
    ...reader,
    "Access-Control-Request-Method": "POST",
    "Access-Control-Request-Headers": "content-type",
  });
  assert.equal(options.status, 204);
  assert.equal(options.headers["access-control-allow-origin"], "*");
  assert.equal(options.headers["access-control-allow-credentials"], undefined);
  assert.match(options.headers["access-control-allow-methods"] ?? "", /\bPOST\b/);
  assert.match(options.headers["access-control-allow-headers"] ?? "", /\bcontent-type\b/i);
  await submit(send, 400, body.replace("Ink Moon", "passphrase=fictional"));
  await submit(send, 400, body + "\n");
  await submit(send, 201);
  await submit(send, 200);
  await submit(send, 409, body.replace("Ink Moon", "Blue Moon"));
  const read = await send(path);
  assert.equal(read.status, 405);
  assert.ok(!read.text.includes("Ink Moon"));
  const visitor = await send("/");
  assert.equal(visitor.status, 200);
  assert.match(visitor.text, /type="password"/);
  assert.ok(!visitor.text.includes(id) && !visitor.text.includes("Ink Moon"));
});
await withReceiver(async (send) => {
  const cookie = await owner(send, true);
  await submit(send, 200);
  await form(send, "/delete", { id }, cookie);
});
await withReceiver(async (send) => {
  await owner(send, false);
});
console.log("PASS standalone inbox receipt, persistence, and owner deletion");
