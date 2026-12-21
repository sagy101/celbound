import { EventEmitter } from "node:events";
import type { RequestOptions } from "node:https";
import { Readable } from "node:stream";
import { beforeEach, expect, it, vi } from "vitest";
import { readPublic } from "./http";

interface Answer {
  address: string;
  family: number;
}
interface Reply {
  statusCode: number;
  headers: Record<string, string>;
  body?: Buffer[];
}
const network = vi.hoisted(() => ({
  lookup:
    vi.fn<
      (host: string, options: object, done: (error: Error | null, ips: Answer[]) => void) => void
    >(),
  get: vi.fn<(options: RequestOptions, receive: (response: Readable) => void) => EventEmitter>(),
}));
vi.mock("node:dns", () => ({ lookup: network.lookup }));
vi.mock("node:https", () => ({ get: network.get }));

const site = "https://shelf.example";
const address = [93, 54, 61, 34].join(".");
const replies: Reply[] = [];
function resolveTo(...addresses: string[]) {
  network.lookup.mockImplementation((_host, _options, done) => {
    done(
      null,
      addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
    );
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  replies.length = 0;
  resolveTo(address);
  network.get.mockImplementation((_options, receive) => {
    const request = new EventEmitter();
    const reply = replies.shift();
    queueMicrotask(() => {
      if (!reply) request.emit("error", Error("unavailable"));
      else receive(Object.assign(Readable.from(reply.body ?? []), reply));
    });
    return request;
  });
});

function read(path = "/", signal = new AbortController().signal) {
  return readPublic(site + path, signal, "html");
}
function html(text = "hi") {
  replies.push({
    statusCode: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: [Buffer.from(text)],
  });
}

it("pins the resolved address even across relative redirects, keeping TLS and Host on the original name", async () => {
  replies.push({ statusCode: 302, headers: { location: "/edition?q=night" } });
  html();
  const page = await read("/find#sample");
  expect(page?.url).toBe(site + "/edition?q=night");
  expect(page?.type).toBe("text/html");
  expect(new TextDecoder().decode(page?.bytes)).toBe("hi");
  expect(network.lookup).toHaveBeenCalledOnce();
  expect(network.get.mock.calls.map(([options]) => options.path)).toEqual([
    "/find",
    "/edition?q=night",
  ]);
  for (const [options] of network.get.mock.calls) {
    expect(options).toMatchObject({
      hostname: address,
      servername: "shelf.example",
      agent: false,
      rejectUnauthorized: true,
    });
    expect(options.headers).toMatchObject({ Host: "shelf.example" });
    expect(options.auth).toBeUndefined();
    expect(Object.keys(options.headers ?? {}).join()).not.toMatch(/authorization|cookie|referer/i);
  }
});

it.each([
  "http://shelf.example",
  "blob:https://shelf.example/opaque",
  "https://u@shelf.example",
  "https://u:p@shelf.example",
  "https://shelf.example:8443",
  "https://[::1]",
  "https://127.0.0.1",
  "local",
  "not a url",
])("rejects invalid destinations before lookup · %s", async (url) => {
  expect(await readPublic(url, new AbortController().signal, "html")).toBeNull();
  expect(network.lookup).not.toHaveBeenCalled();
  expect(network.get).not.toHaveBeenCalled();
});

it.each([
  "127.0.0.1",
  "10.0.0.1",
  "169.254.2.3",
  "100.64.1.3",
  "192.0.2.77",
  "224.0.0.1",
  "::1",
  "::ffff:10.0.0.2",
  "fc00::2",
  "fe80::1",
  "64:ff9b::a00:1",
  "2001:db8::1",
  "2002::1",
  "3fff::1",
])("declines mixed public and restricted answers · %s", async (ip) => {
  resolveTo(address, ip);
  expect(await read()).toBeNull();
  expect(network.get).not.toHaveBeenCalled();
});

it("accepts public IPv6 and icon responses", async () => {
  resolveTo("2601:1234::5");
  replies.push({
    statusCode: 200,
    headers: { "content-type": "image/png" },
    body: [Buffer.of(1, 2)],
  });
  const image = await readPublic(site, new AbortController().signal, "image");
  expect(image?.type).toBe("image/png");
  expect(network.get.mock.calls[0]?.[0].hostname).toBe("2601:1234::5");
});

it.each([
  "//other.example/a",
  "http://shelf.example",
  "https://u:p@shelf.example",
  "https://shelf.example:8443",
  "https://[",
])("declines a redirect to %s", async (location) => {
  replies.push({ statusCode: 301, headers: { location } });
  expect(await read()).toBeNull();
  expect(network.get).toHaveBeenCalledOnce();
});

it("stops a redirect chain", async () => {
  for (let i = 0; i < 10; i++)
    replies.push({ statusCode: 307, headers: { location: "/" + String(i) } });
  expect(await read()).toBeNull();
  expect(network.get.mock.calls.length).toBeLessThanOrEqual(4);
});
it("refuses unexpected media, failed requests and empty DNS answers", async () => {
  replies.push(
    { statusCode: 200, headers: { "content-type": "image/png" } },
    { statusCode: 503, headers: {} },
  );
  expect(await read()).toBeNull();
  expect(await read()).toBeNull();
  expect(await read()).toBeNull();
  resolveTo();
  expect(await read()).toBeNull();
  expect(network.get).toHaveBeenCalledTimes(3);
});
it("enforces streamed byte limits independently of Content-Length", async () => {
  replies.push({
    statusCode: 200,
    headers: { "content-type": "text/html" },
    body: [Buffer.alloc(2 * 1024 * 1024), Buffer.of(1)],
  });
  expect(await read()).toBeNull();
  replies.push({
    statusCode: 200,
    headers: { "content-type": "image/png", "content-length": "4" },
    body: [Buffer.alloc(256 * 1024 + 1)],
  });
  expect(await readPublic(site, new AbortController().signal, "image")).toBeNull();
});

it("cancels a stalled lookup without connecting after the answer arrives", async () => {
  network.lookup.mockImplementation(() => undefined);
  const controller = new AbortController();
  const pending = read("/", controller.signal);
  controller.abort();
  await expect(pending).resolves.toBeNull();
  network.lookup.mock.calls[0]?.[2](null, [{ address, family: 4 }]);
  expect(await read("/", controller.signal)).toBeNull();
  expect(network.lookup).toHaveBeenCalledOnce();
  expect(network.get).not.toHaveBeenCalled();
});

it("declines oversized Content-Length, compressed responses and incomplete reads", async () => {
  const headers = { "content-type": "text/html" };
  replies.push(
    { statusCode: 200, headers: { ...headers, "content-length": String(2 ** 22) } },
    { statusCode: 200, headers: { ...headers, "content-encoding": "gzip" } },
  );
  expect(await read()).toBeNull();
  expect(await read()).toBeNull();
  network.get.mockImplementationOnce((_options, receive) => {
    const stream = Object.assign(
      new Readable({
        read() {
          this.destroy(Error("truncated"));
        },
      }),
      {
        statusCode: 200,
        headers,
      },
    );
    receive(stream);
    return new EventEmitter();
  });
  expect(await read()).toBeNull();
});

it("aborts a stalled request under the same deadline as DNS", async () => {
  const clock = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(clock.signal);
  try {
    network.get.mockImplementationOnce(({ signal }) => {
      const request = new EventEmitter();
      signal?.addEventListener("abort", () => {
        request.emit("error", Error("timeout"));
      });
      queueMicrotask(() => {
        clock.abort();
      });
      return request;
    });
    await expect(read()).resolves.toBeNull();
    expect(timeout).toHaveBeenCalledWith(6000);
    expect(network.get).toHaveBeenCalledOnce();
  } finally {
    timeout.mockRestore();
  }
});
