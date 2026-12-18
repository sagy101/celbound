import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hashPassphrase } from "../../lib/passphrase";
import { checkAccess } from "../auth/guard";
import { sessionCookie } from "../auth/session";
import { commandContext } from "./commands";
import { ownerKey } from "./launch.server";

const hosted = "https://cinema.example";
const local = "http://localhost:3000";
const secret = randomBytes(32).toString("hex");
const cookie = sessionCookie(secret);
const hash = await hashPassphrase(randomBytes(24).toString("hex"));

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", secret);
  vi.stubEnv("APP_PASSPHRASE_HASH", hash);
  vi.stubEnv("DATA_DIR", tmpdir());
  vi.stubEnv("CELBOUND_CINEMA", "1");
  vi.stubEnv("CELBOUND_CINEMA_ORIGIN", hosted);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

function dispatch(
  site: string,
  origin: string | null = site,
  method = "POST",
  extra: Record<string, string> = {},
) {
  const headers = new Headers({ cookie, "x-cinema-tab": "tab", ...extra });
  if (origin !== null) headers.set("origin", origin);
  const request = new Request(site + "/_serverFn/cinema", { method, headers });
  return checkAccess(request, true, secret) ?? commandContext(request);
}

it("admits a signed-in same-origin POST at the pinned HTTPS origin", () => {
  expect(dispatch(hosted)).toMatchObject({ account: ownerKey(cookie, secret), tab: "tab" });
});

it("allows only loopback with no configured origin and still requires POST", () => {
  vi.stubEnv("CELBOUND_CINEMA_ORIGIN", undefined);
  expect(dispatch(local)).toMatchObject({ account: ownerKey(cookie, secret) });
  expect(() => dispatch(local, local, "GET")).toThrow("Playback unavailable");
  expect(() => dispatch(hosted)).toThrow("Playback unavailable");
});

it.each([
  local,
  "http://cinema.example",
  "https://cinema.example:8443",
  "https://cinema.example.org",
])("rejects self-consistent but unpinned commands from %s", (site) => {
  expect(() => dispatch(site)).toThrow("Playback unavailable");
});

it.each([null, "null", local, "https://other.example", hosted + ":8443"])(
  "requires an exact Origin header on hosted commands, received %j",
  (origin) => {
    expect(() => dispatch(hosted, origin)).toThrow("Playback unavailable");
  },
);

it("keeps login and opt-in mandatory on the pinned host", () => {
  for (const session of ["", sessionCookie(secret, 0), sessionCookie("b".repeat(64))])
    expect(dispatch(hosted, hosted, "POST", { cookie: session })).toMatchObject({ status: 401 });
  vi.stubEnv("CELBOUND_CINEMA", undefined);
  expect(() => dispatch(hosted)).toThrow("Playback unavailable");
});

it("compares the caller against the public HTTPS origin behind TLS termination", () => {
  const internal = "http://cinema.example";
  const proxy = { host: "cinema.example", "x-forwarded-proto": "https" };
  expect(dispatch(internal, hosted, "POST", proxy)).toMatchObject({
    account: ownerKey(cookie, secret),
  });
  expect(() => dispatch(internal, internal, "POST", proxy)).toThrow("Playback unavailable");
  expect(() =>
    dispatch(local, hosted, "POST", { ...proxy, "x-forwarded-host": "cinema.example" }),
  ).toThrow("Playback unavailable");
});
