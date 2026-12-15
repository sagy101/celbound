import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { hashPassphrase } from "../../lib/passphrase";
import { reserveAttempt } from "./attempts";
import { checkAccess } from "./guard";
import { submitLogin } from "./login";

const dir = mkdtempSync(join(tmpdir(), "tracktv-login-"));
const passphrase = randomBytes(24).toString("base64url");
const secret = randomBytes(32).toString("hex");

beforeAll(async () => {
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("SESSION_SECRET", secret);
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase(passphrase));
});
afterAll(() => {
  getDatabase().$client.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function login(body?: BodyInit) {
  return submitLogin({
    request: new Request("https://app.test/login", {
      method: "POST",
      ...(body !== undefined && { body }),
    }),
  });
}
it("rejects malformed, duplicate and oversized forms before they consume an attempt", async () => {
  for (const body of [
    undefined,
    "json",
    new URLSearchParams(),
    new URLSearchParams("passphrase=a&passphrase=b"),
    new URLSearchParams({ passphrase: "x".repeat(257) }),
    new URLSearchParams({ passphrase: "x".repeat(5000) }),
  ]) {
    expect((await login(body)).status).toBe(400);
  }
});
it("admits a valid session on private requests and denies unauthenticated requests before dispatch", async () => {
  const issued = await login(new URLSearchParams({ passphrase }));
  expect(issued.status).toBe(303);
  const cookie = issued.headers.get("set-cookie");
  if (!cookie) throw new Error("Missing issued session");
  const privateRequest = new Request("https://app.test/library", { headers: { cookie } });
  expect(checkAccess(privateRequest, false, secret)).toBeUndefined();
  expect(checkAccess(privateRequest, true, secret)).toBeUndefined();
  for (const path of ["/login", "/health"]) {
    expect(checkAccess(new Request("https://app.test" + path), false, secret)).toBeUndefined();
  }
  const privateUrl = new Request("https://app.test/library");
  expect(checkAccess(privateUrl, false, secret)?.headers.get("Location")).toBe("/login");
  expect(checkAccess(privateUrl, true, secret)?.status).toBe(401);
  expect(checkAccess(new Request(privateUrl, { method: "POST" }), false, secret)?.status).toBe(401);
});
it("reserves attempts before verification, returns Retry-After, and releases the expired window", async () => {
  const bad = new URLSearchParams({ passphrase: "wrong" });
  const responses = await Promise.all(Array.from({ length: 6 }, () => login(bad)));
  expect(responses.map((r) => r.status).sort()).toEqual([401, 401, 401, 401, 401, 429]);
  const blocked = responses.find((r) => r.status === 429);
  expect(Number(blocked?.headers.get("retry-after"))).toBeGreaterThan(890);
  expect(await blocked?.text()).toContain("Try again");
  expect(reserveAttempt(getDatabase(), Date.now() + 900_000).succeeded).toBeTypeOf("function");
});
