// Run inside the release image with --network none. A loopback server checks the
// production YAML's bucket, prefix, address style and signature scope.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { getCACertificates } from "node:tls";

// Litestream uses system trust roots for HTTPS to R2.
assert.ok(getCACertificates("system").length > 0, "Image is missing system TLS trust roots");

let requests = 0;
const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  assert.equal(request.method, "GET");
  assert.equal(url.pathname, "/fixture");
  assert.ok(url.searchParams.get("prefix")?.startsWith("tracktv/"));
  assert.match(
    request.headers.authorization ?? "",
    /Credential=fixture-key\/\d{8}\/auto\/s3\/aws4_request/,
  );
  requests++;
  response.setHeader("Content-Type", "application/xml");
  response.end("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>");
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const restore = spawn(
    "litestream",
    ["restore", "-config", "/etc/litestream.yml", "-if-replica-exists", "/data/tracktv.sqlite"],
    {
      env: { ...process.env, R2_ENDPOINT: "http://127.0.0.1:" + String(address.port) },
      stdio: "inherit",
    },
  );
  await once(restore, "close");
  assert.equal(restore.exitCode, 0);
  assert.ok(requests > 0);
} finally {
  server.close();
}
