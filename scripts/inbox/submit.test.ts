import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import { createSubmit } from "./submit.ts";

const id = "65ee9622-55f5-4a6c-aebd-238b502247b0";
const json = '{"version":1}';

async function fixture(t: TestContext) {
  const saved: string[] = [];
  let time = 0;
  const submit = createSubmit(
    (key, body) => {
      assert.equal(key, id);
      saved.push(body);
      return "created";
    },
    (text) => (text === json ? "feedback" : null),
    () => time,
  );
  const server = createServer((req, res) => {
    void submit(req, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing listener");
  const url = "http://127.0.0.1:" + String(address.port) + "/v1/reports/";
  return {
    saved,
    advance: () => {
      time += 60000;
    },
    request: (method = "POST", body?: BodyInit, key = id, type = "application/json") =>
      fetch(url + key, {
        method,
        headers: { "Content-Type": type, Origin: "https://reader.invalid" },
        ...(body !== undefined ? { body } : {}),
      }),
  };
}

void test("cross-origin submission is write-only and returns a receipt for the reviewed bytes", async (t) => {
  const { request, saved } = await fixture(t);
  const preflight = await request("OPTIONS");
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(preflight.headers.get("Access-Control-Allow-Credentials"), null);
  const receipt = await request("POST", json);
  assert.equal(receipt.status, 201);
  assert.deepEqual(await receipt.json(), { receipt: id });
  assert.equal((await request("GET")).status, 405);
  assert.deepEqual(saved, [json]);
});

void test("refuses malformed, oversized and unsupported submissions", async (t) => {
  const { request, saved } = await fixture(t);
  assert.equal((await request("POST", json, "missing")).status, 400);
  assert.equal((await request("POST", json, id, "text/plain")).status, 415);
  assert.equal((await request("POST", "{}")).status, 400);
  assert.equal((await request("POST", new Uint8Array([255]))).status, 400);
  assert.equal((await request("POST", "a".repeat(16385))).status, 413);
  assert.deepEqual(saved, []);
});

void test("one deployment bounds submissions without storing IP addresses", async (t) => {
  const { request, advance, saved } = await fixture(t);
  for (let i = 0; i < 20; i++) assert.equal((await request("POST", json)).status, 201);
  assert.equal((await request("POST", json)).status, 429);
  assert.equal(saved.length, 20);
  advance();
  assert.equal((await request("POST", json)).status, 201);
});
