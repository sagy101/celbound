import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";

async function check(responses: readonly string[]) {
  let calls = 0;
  const server = createServer((_req, res) => {
    res.end(responses[calls++] ?? "");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const child = spawn(
      "bash",
      [
        "scripts/wait-for-release.sh",
        "http://127.0.0.1:" + String(address.port) + "/health",
        "v0.1.0",
        String(responses.length),
        "0",
      ],
      { stdio: "ignore" },
    );
    await once(child, "close");
    return { code: child.exitCode, calls };
  } finally {
    server.close();
  }
}
void test("requires a healthy endpoint reporting the precise release tag", async () => {
  const old = '{"status":"ok","version":"v0.1"}';
  const unhealthy = '{"status":"error","version":"v0.1.0"}';
  const exact = '{"status":"ok","version":"v0.1.0"}';
  assert.deepEqual(await check(["invalid", old, unhealthy, exact]), { code: 0, calls: 4 });
  assert.deepEqual(await check([old, unhealthy]), { code: 1, calls: 2 });
});
