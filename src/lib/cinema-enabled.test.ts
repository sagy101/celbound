import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cinemaEnabled,
  cinemaOriginAllowed,
  cinemaRequestURL,
  secureCinemaLocation,
} from "./cinema-enabled";

const hosted = "https://celbound.example";
const local = new URL("http://localhost:3000/cinema-screen");

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each([undefined, "", "0", "true", " 1"])("requires the exact flag with value %s", (flag) => {
  vi.stubEnv("CELBOUND_CINEMA", flag);
  vi.stubEnv("CELBOUND_CINEMA_ORIGIN", hosted);
  expect(cinemaOriginAllowed(new URL(hosted))).toBe(false);
  vi.stubEnv("CELBOUND_CINEMA_ORIGIN", undefined);
  expect(cinemaOriginAllowed(local)).toBe(false);
});

it.each([undefined, ""])("restricts an absent or empty origin (%s) to loopback", (origin) => {
  vi.stubEnv("CELBOUND_CINEMA", "1");
  vi.stubEnv("CELBOUND_CINEMA_ORIGIN", origin);
  expect(cinemaOriginAllowed(local)).toBe(true);
  expect(cinemaOriginAllowed(new URL("https://127.0.0.1:8443"))).toBe(true);
  for (const url of [hosted, "http://localhost.example", "https://[::1]", "ftp://localhost"])
    expect(cinemaOriginAllowed(new URL(url))).toBe(false);
});

it("allows only the exact configured HTTPS origin, independent of request path", () => {
  vi.stubEnv("CELBOUND_CINEMA", "1");
  vi.stubEnv("CELBOUND_CINEMA_ORIGIN", hosted);
  expect(cinemaOriginAllowed(new URL(hosted + "/cinema-screen?test=1"))).toBe(true);
  expect(cinemaOriginAllowed(local)).toBe(false);
  for (const url of [
    "http://celbound.example",
    "https://app.celbound.example",
    "https://celbound.example.org",
    "https://user@celbound.example",
    "https://celbound.example:8443",
    "blob:https://celbound.example/sample",
  ])
    expect(cinemaOriginAllowed(new URL(url))).toBe(false);
});

it.each([
  " ",
  "invalid",
  "http://celbound.example",
  "https://Celbound.example",
  "https://user@celbound.example",
  hosted + ".",
  hosted + "/",
  hosted + "/app",
  hosted + "?value",
  hosted + "#value",
  hosted + ":443",
  hosted + ":8443",
  hosted + " ",
])("denies malformed or ambiguous configuration %s without falling back", (origin) => {
  vi.stubEnv("CELBOUND_CINEMA", "1");
  vi.stubEnv("CELBOUND_CINEMA_ORIGIN", origin);
  expect(cinemaEnabled()).toBe(true);
  expect(cinemaOriginAllowed(local)).toBe(false);
  expect(cinemaOriginAllowed(new URL(hosted))).toBe(false);
  if (URL.canParse(origin)) expect(cinemaOriginAllowed(new URL(origin))).toBe(false);
});

it("checks the browser protocol and hostname independently of server configuration", () => {
  vi.stubEnv("CELBOUND_CINEMA", undefined);
  expect(secureCinemaLocation({ protocol: "https:", hostname: "" })).toBe(false);
  expect(secureCinemaLocation(new URL(hosted))).toBe(true);
  expect(secureCinemaLocation(local)).toBe(true);
  expect(secureCinemaLocation(new URL("http://127.0.0.1:8080"))).toBe(true);
  for (const url of ["http://celbound.example", "http://localhost.example", "ftp://localhost"])
    expect(secureCinemaLocation(new URL(url))).toBe(false);
});

describe("server request origin", () => {
  const host = "celbound.example";
  const internal = "http://" + host;
  const proxy = { host, "x-forwarded-proto": "https" };

  beforeEach(() => {
    vi.stubEnv("CELBOUND_CINEMA", "1");
    vi.stubEnv("CELBOUND_CINEMA_ORIGIN", hosted);
  });

  it("accepts direct HTTPS and compares a supplied Host case-insensitively", () => {
    expect(cinemaRequestURL(new Request(hosted))?.origin).toBe(hosted);
    const request = new Request(hosted, { headers: { host: host.toUpperCase() } });
    expect(cinemaRequestURL(request)?.origin).toBe(hosted);
  });

  it("upgrades only the protocol for a matching HTTPS proxy", () => {
    const path = "/cinema-screen?test=1";
    const headers = { ...proxy, "x-forwarded-host": host.toUpperCase() };
    const request = new Request(internal + path, { headers });
    expect(cinemaRequestURL(request)?.href).toBe(hosted + path);
    expect(request.url).toBe(internal + path);
  });

  it.each([
    [hosted, { host: "other.example" }],
    [hosted, { host: host + ":443" }],
    [hosted, { host: host + ", " + host }],
    [hosted, { "x-forwarded-proto": "http" }],
    [hosted, { "x-forwarded-host": "other.example" }],
    [internal, {}],
    [internal, { host }],
    [internal, { "x-forwarded-proto": "https", "x-forwarded-host": host }],
    [internal, { ...proxy, host: "other.example" }],
    [internal, { ...proxy, "x-forwarded-proto": "HTTPS" }],
    [internal, { ...proxy, "x-forwarded-proto": "https, https" }],
    [internal, { ...proxy, "x-forwarded-host": host + ", " + host }],
    [internal, { ...proxy, forwarded: "host=other.example;proto=http" }],
    [internal + ":443", { ...proxy, host: host + ":443" }],
    ["http://other.example", { ...proxy, host: "other.example" }],
    ["http://localhost", { ...proxy, host: "localhost", "x-forwarded-host": host }],
  ] satisfies [string, Record<string, string>][])(
    "rejects ambiguous or insecure request %#",
    (url, headers) => {
      expect(cinemaRequestURL(new Request(url, { headers }))).toBeNull();
    },
  );

  it.each([
    { "x-forwarded-host": host },
    { "x-forwarded-proto": "https" },
    { "x-forwarded-proto": "http, https" },
    { "x-forwarded-proto": "https", "x-forwarded-host": host },
    { forwarded: "host=celbound.example;proto=https" },
  ] satisfies Record<string, string>[])(
    "rejects conflicting forwarding on a loopback-only request %#",
    (forwarding) => {
      for (const pin of [undefined, ""]) {
        vi.stubEnv("CELBOUND_CINEMA_ORIGIN", pin);
        const headers = new Headers(forwarding);
        headers.set("host", local.host);
        expect(cinemaRequestURL(new Request(local, { headers }))).toBeNull();
      }
    },
  );

  it("preserves the original loopback origin when the forwarding values agree", () => {
    vi.stubEnv("CELBOUND_CINEMA_ORIGIN", undefined);
    const headers = {
      host: local.host,
      "x-forwarded-host": local.host,
      "x-forwarded-proto": "http",
    };
    expect(cinemaRequestURL(new Request(local, { headers }))?.origin).toBe(local.origin);
  });

  it("never upgrades an unconfigured or disabled installation", () => {
    const request = new Request(internal, { headers: proxy });
    vi.stubEnv("CELBOUND_CINEMA", "0");
    expect(cinemaRequestURL(request)).toBeNull();
    vi.stubEnv("CELBOUND_CINEMA", "1");
    vi.stubEnv("CELBOUND_CINEMA_ORIGIN", hosted + "/");
    expect(cinemaRequestURL(request)).toBeNull();
    vi.stubEnv("CELBOUND_CINEMA_ORIGIN", "");
    expect(cinemaRequestURL(request)).toBeNull();
    expect(cinemaRequestURL(new Request(local))?.href).toBe(local.href);
    expect(cinemaRequestURL(new Request(local, { headers: { host: local.host } }))?.href).toBe(
      local.href,
    );
    expect(cinemaRequestURL(new Request(local, { headers: { host } }))).toBeNull();
  });
});
