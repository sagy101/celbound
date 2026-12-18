import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deferred } from "../../tests/deferred";
import { RealDebridError } from "../../integrations/real-debrid/transport";
import { closeRemote, connectRemote, getRemote } from "./remote-session.server";

const request = vi.fn<typeof fetch>();
const token = "fictional-server-only";
const site = "https://cinema.example";
const signal = new AbortController().signal;
const owners = Array.from({ length: 33 }, (_, i) => i.toString(16).padStart(64, "0"));
const first = "a".repeat(64);
const second = "b".repeat(64);
const premium = (seconds = 7200) => Response.json({ type: "premium", premium: seconds });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CELBOUND_CINEMA", "1");
  vi.stubEnv("CELBOUND_CINEMA_ORIGIN", site);
  vi.stubEnv("REAL_DEBRID_API_TOKEN", token);
  vi.stubGlobal(
    "fetch",
    request.mockImplementation(() => Promise.resolve(premium())),
  );
});
afterEach(() => {
  for (const owner of [first, second, ...owners]) closeRemote(owner);
  request.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps separate clients for two grants and retires only the disconnected grant", async () => {
  const command = new AbortController();
  await expect(connectRemote(first, command.signal)).resolves.toBeUndefined();
  command.abort();
  const client = getRemote(first);
  expect(JSON.stringify(client)).not.toContain(token);
  expect(() => getRemote(second)).toThrow(new RealDebridError("authorization"));
  await connectRemote(second, signal);
  expect(getRemote(second)).not.toBe(client);
  await expect(connectRemote(first, signal)).rejects.toMatchObject({ code: "conflict" });
  expect(request).toHaveBeenCalledTimes(2);
  closeRemote(first);
  closeRemote(first);
  expect(client.signal.aborted).toBe(true);
  expect(() => getRemote(first)).toThrow(new RealDebridError("authorization"));
  expect(getRemote(second).signal.aborted).toBe(false);
});

it.each([
  ["CELBOUND_CINEMA", "0"],
  ["CELBOUND_CINEMA_ORIGIN", undefined],
  ["CELBOUND_CINEMA_ORIGIN", "http://localhost"],
  ["CELBOUND_CINEMA_ORIGIN", site + "/"],
  ["CELBOUND_CINEMA_ORIGIN", site + ":8443"],
  ["CELBOUND_CINEMA_ORIGIN", "bad origin"],
  ["REAL_DEBRID_API_TOKEN", undefined],
] as const)("requires explicit hosted setup, %s = %s", async (key, value) => {
  vi.stubEnv(key, value);
  await expect(connectRemote(first, signal)).rejects.toMatchObject({ code: "unsupported" });
  expect(request).not.toHaveBeenCalled();
});

it("rejects malformed grant identities and pre-cancelled commands before contacting the provider", async () => {
  await expect(connectRemote("invalid", signal)).rejects.toMatchObject({ code: "authorization" });
  await expect(connectRemote(first, AbortSignal.abort())).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(request).not.toHaveBeenCalled();
});

it.each([
  ["CELBOUND_CINEMA", "0"],
  ["CELBOUND_CINEMA_ORIGIN", "https://other.example"],
  ["REAL_DEBRID_API_TOKEN", "rotated"],
] as const)("invalidates every prior client when %s changes", async (key, value) => {
  await connectRemote(first, signal);
  await connectRemote(second, signal);
  const clients = [getRemote(first), getRemote(second)];
  const previous = process.env[key];
  vi.stubEnv(key, value);
  expect(() => getRemote(first)).toThrow(RealDebridError);
  expect(clients.every((client) => client.signal.aborted)).toBe(true);
  vi.stubEnv(key, previous);
  expect(() => getRemote(second)).toThrow(RealDebridError);
  expect(request).toHaveBeenCalledTimes(2);
});

it("cannot install a client if the token rotated during its profile read", async () => {
  const pending = connectRemote(first, signal);
  vi.stubEnv("REAL_DEBRID_API_TOKEN", "rotated");
  await expect(pending).rejects.toBeInstanceOf(RealDebridError);
  expect(() => getRemote(first)).toThrow(RealDebridError);
  expect(vi.getTimerCount()).toBe(0);
});

it("prevents an interrupted login from replacing or removing its successor", async () => {
  const held = deferred<Response>();
  request.mockReturnValueOnce(held.promise);
  const pending = connectRemote(first, signal);
  expect(() => getRemote(first)).toThrow(RealDebridError);
  await expect(connectRemote(first, signal)).rejects.toMatchObject({ code: "conflict" });
  closeRemote(first);
  expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await connectRemote(first, signal);
  const fresh = getRemote(first);
  held.resolve(premium());
  await expect(pending).rejects.toMatchObject({ code: "cancelled" });
  expect(getRemote(first)).toBe(fresh);
  expect(fresh.signal.aborted).toBe(false);
});

it("bounds pending profile requests and frees a cancelled slot", async () => {
  const abort = new AbortController();
  const pending = owners.slice(0, 4).map((key) => connectRemote(key, abort.signal));
  const blocked = expect(connectRemote(first, signal)).rejects.toMatchObject({ code: "conflict" });
  abort.abort();
  const rejected = Promise.allSettled(pending);
  await blocked;
  expect((await rejected).every((result) => result.status === "rejected")).toBe(true);
  expect(request).toHaveBeenCalledTimes(4);
  await connectRemote(first, signal);
  expect(getRemote(first).signal.aborted).toBe(false);
});

it("limits the total without evicting an active grant and frees expired slots", async () => {
  for (const key of owners.slice(0, 32)) await connectRemote(key, signal);
  await expect(connectRemote(first, signal)).rejects.toMatchObject({ code: "conflict" });
  expect(request).toHaveBeenCalledTimes(32);
  vi.advanceTimersByTime(7_200_000);
  await connectRemote(first, signal);
  expect(getRemote(first).signal.aborted).toBe(false);
});

it("removes a provider session on early subscription expiry or an authorization rejection", async () => {
  request.mockResolvedValueOnce(premium(1));
  await connectRemote(first, signal);
  vi.advanceTimersByTime(1000);
  expect(() => getRemote(first)).toThrow(new RealDebridError("authorization"));
  await connectRemote(first, signal);
  request.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(getRemote(first).ready([], signal)).rejects.toMatchObject({ code: "authorization" });
  expect(() => getRemote(first)).toThrow(new RealDebridError("authorization"));
});

it("reports timeouts and network errors without retaining a slot or exposing secrets", async () => {
  const command = new AbortController();
  const pending = connectRemote(first, command.signal);
  command.abort(new DOMException(token, "TimeoutError"));
  await expect(pending).rejects.toMatchObject({ code: "timeout", message: "timeout" });
  request.mockRejectedValueOnce(Error(token));
  await expect(connectRemote(first, signal)).rejects.toMatchObject({
    code: "unavailable",
    message: "unavailable",
  });
  expect(() => getRemote(first)).toThrow(RealDebridError);
  await connectRemote(first, signal);
  expect(request).toHaveBeenCalledTimes(3);
});
