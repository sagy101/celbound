import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configuredInbox, sendReport } from "./send-report";

const origin = "https://reports.invalid";
const json = '{"sample": "Fictional"}';
const id = crypto.randomUUID();
const signal = new AbortController().signal;
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", request);
  vi.stubEnv("VITE_FEEDBACK_ORIGIN", origin);
});
afterEach(() => {
  request.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([
  undefined,
  "",
  "http://reports.invalid",
  origin + "/",
  origin + "/post",
  origin + "?query",
  origin + "#fragment",
  origin + ":8443",
  "https://foo@reports.invalid",
  "https://localhost",
  "https://inbox.local",
  "https://inbox.localhost",
  "https://192.168.0.1",
  "https://127.1",
  "https://[::1]",
  "https://0x7f000001",
  "https://inbox",
  "https://reports.invalid.",
  "https://r_eports.invalid",
])("does not offer delivery to an unsafe or noncanonical origin (%#)", (value) => {
  vi.stubEnv("VITE_FEEDBACK_ORIGIN", value);
  expect(configuredInbox()).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it.each([200, 201])(
  "requires an exact %i receipt and posts the original reviewed bytes",
  async (status) => {
    expect(configuredInbox()).toBe(origin);
    request.mockResolvedValue(Response.json({ receipt: id }, { status }));
    expect(await sendReport({ origin, id, json, signal })).toBe(true);
    expect(request).toHaveBeenCalledOnce();
    const [target, init] = request.mock.calls[0] ?? [];
    expect(target).toBe(origin + "/v1/reports/" + id);
    expect(init).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      body: json,
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  },
);

it.each([
  Response.json({ receipt: crypto.randomUUID() }),
  Response.json({ receipt: id, extra: "unexpected" }),
  Response.json({ receipt: id }, { status: 202 }),
  Response.json({ receipt: id }, { status: 500 }),
  new Response("not JSON"),
])("refuses invalid confirmations without automatic retries (%#)", async (response) => {
  request.mockResolvedValue(response);
  expect(await sendReport({ origin, id, json, signal })).toBe(false);
  expect(request).toHaveBeenCalledOnce();
});

it("checks the origin and abort signal again before delivery", async () => {
  const report = { origin, id, json, signal } as const;
  for (const candidate of [
    { ...report, origin: "https://elsewhere.invalid" },
    { ...report, id: "../elsewhere" },
    { ...report, signal: AbortSignal.abort() },
  ])
    expect(await sendReport(candidate)).toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it("does not replay failed requests or follow a redirect", async () => {
  request.mockRejectedValueOnce(new TypeError("unavailable"));
  expect(await sendReport({ origin, id, json, signal })).toBe(false);
  expect(request).toHaveBeenCalledOnce();
});

it("propagates cancellation to the browser fetch", async () => {
  const controller = new AbortController();
  request.mockImplementationOnce(
    (_target, init) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Canceled", "AbortError"));
        });
      }),
  );
  const sending = sendReport({ origin, id, json, signal: controller.signal });
  controller.abort();
  expect(await sending).toBe(false);
  expect(request).toHaveBeenCalledOnce();
});
