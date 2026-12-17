import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkAccess } from "../auth/guard";
import { sessionCookie } from "../auth/session";
import { cinemaScreen } from "./screen.server";

const secret = randomBytes(32).toString("hex");
const cookie = sessionCookie(secret);
const origin = "http://127.0.0.1:4186";
const path = "/cinema-screen";

function dispatch(url = origin + path, method = "GET", headers: Record<string, string> = {}) {
  const request = new Request(url, { method, headers: { cookie, ...headers } });
  const denied = checkAccess(request, false, secret);
  return cinemaScreen(request, denied) ?? denied;
}

beforeEach(() => {
  vi.stubEnv("CELBOUND_CINEMA", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it.each(["http://localhost:3000", origin])(
  "returns an empty isolated video document at %s",
  async (site) => {
    const response = dispatch(site + path, "GET", { "sec-fetch-site": "same-origin" });
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response?.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response?.headers.get("cache-control")).toBe("private, no-store");
    expect(response?.headers.get("cross-origin-embedder-policy")).toBe("credentialless");
    expect(response?.headers.get("content-security-policy")?.split("; ")).toEqual([
      "default-src 'none'",
      "media-src https://*.real-debrid.com",
      "frame-ancestors 'self'",
      "base-uri 'none'",
      "form-action 'none'",
      "style-src 'unsafe-inline'",
    ]);
    const document = await response?.text();
    expect(document).toContain('<body data-cinema-screen="1"></body>');
    expect(document).not.toMatch(/<(?:script|video|link|iframe|form|a)\b|https?:/i);
    expect(document).not.toContain(secret);
    expect(document).not.toContain(cookie);
  },
);

it("returns GET headers without a body for HEAD", () => {
  const response = dispatch(undefined, "HEAD", { origin });
  expect(response?.status).toBe(200);
  expect(response?.body).toBeNull();
  expect(response?.headers).toEqual(dispatch()?.headers);
});

it.each(["GET", "HEAD"])(
  "never redirects an unauthenticated frame into the app on %s",
  (method) => {
    for (const cookie of ["", sessionCookie(secret, 0), sessionCookie("a".repeat(64))]) {
      const response = dispatch(undefined, method, { cookie });
      expect(response?.status).toBe(401);
      expect(response?.headers.has("location")).toBe(false);
      expect(response?.body).toBeNull();
    }
  },
);

it.each([undefined, "0", "true"])("keeps the screen unavailable with opt-in %s", (value) => {
  vi.stubEnv("CELBOUND_CINEMA", value);
  expect(dispatch()?.status).toBe(404);
  expect(dispatch()?.body).toBeNull();
});

it.each([
  ["https://example.org" + path, {}],
  ["https://localhost.example.org" + path, {}],
  [origin + path + "?src=private", {}],
  [origin + path, { origin: "http://127.0.0.1:4000" }],
  [origin + path, { origin: "null" }],
  [origin + path, { "sec-fetch-site": "cross-site" }],
  [origin + path, { "sec-fetch-site": "same-site" }],
] satisfies [string, Record<string, string>][])(
  "refuses unsupported screen requests %#",
  (url, headers) => {
    const response = dispatch(url, "GET", headers);
    expect(response?.status).toBe(404);
    expect(response?.headers.get("cache-control")).toBe("private, no-store");
    expect(response?.body).toBeNull();
  },
);

it.each(["POST", "PUT", "OPTIONS"])("refuses %s instead of dispatching app actions", (method) => {
  const response = dispatch(undefined, method);
  expect(response?.status).toBe(405);
  expect(response?.headers.get("Allow")).toBe("GET, HEAD");
  expect(response?.body).toBeNull();
});

it("preserves existing auth behavior on ordinary routes", () => {
  expect(dispatch(origin + "/")).toBeUndefined();
  expect(dispatch(origin + "/", "GET", { cookie: "" })?.headers.get("location")).toBe("/login");
  expect(dispatch(origin + "/login", "GET", { cookie: "" })).toBeUndefined();
});
