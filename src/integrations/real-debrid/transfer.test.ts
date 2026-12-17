import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VideoCandidate } from "../../lib/cinema";
import { connectRealDebrid, type RealDebrid, type TransferState } from "./client";
import { connectRemoteDebrid } from "./remote.server";

const root = "https://api.real-debrid.com/rest/1.0/";
const signal = new AbortController().signal;
const candidate: VideoCandidate = {
  hash: "a".repeat(40),
  fileIndex: 0,
  filename: "Sky Courier S01E02.mkv",
  bytes: 1200,
  seeders: 5,
  observedAt: 100000,
};
const row = { hash: candidate.hash, id: "transfer", status: "downloaded" };
const file = { id: 7, path: "/Series/" + candidate.filename, bytes: 1200, selected: 0 };
const waiting = {
  ...row,
  status: "waiting_files_selection",
  files: [file],
  progress: 0,
  links: [],
};
const done = {
  ...row,
  files: [{ ...file, selected: 1 }],
  progress: 100,
  links: ["https://real-debrid.com/d/test"],
};
const request = vi.fn<typeof fetch>();
const list = (rows: (typeof row)[] = [], count = rows.length) =>
  Response.json(rows, { headers: { "X-Total-Count": String(count) } });
const added = () => Response.json({ id: row.id }, { status: 201 });
const selected = () => new Response(null, { status: 204 });
function respond(...responses: Response[]) {
  for (const response of responses) request.mockResolvedValueOnce(response);
}
function calls() {
  return request.mock.calls.map(([url, init]) => [
    typeof url === "string" ? url.slice(root.length) : url,
    init?.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init?.method,
  ]);
}
async function connect() {
  respond(Response.json({ type: "premium", premium: 3600 }));
  const client = await connectRemoteDebrid("fictional", signal);
  if (!client.prepareStep) throw Error("Missing server preparation");
  return { client, step: client.prepareStep.bind(client) };
}
async function pending(
  step: NonNullable<RealDebrid["prepareStep"]>,
  state?: TransferState,
  choice = candidate,
) {
  const result = await step(choice, signal, state);
  if (result.ready) throw Error("Expected a pending transfer");
  return result;
}

beforeEach(() => {
  vi.useFakeTimers({ now: 100000 });
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  request.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps remote steps off browser clients", async () => {
  vi.stubGlobal("window", { isSecureContext: true, location: new URL("https://tracker.example") });
  respond(Response.json({ type: "premium", premium: 3600 }));
  const browser = await connectRealDebrid("fictional", signal);
  expect(browser).not.toHaveProperty("prepareStep");
});

it("adds once, reads one snapshot per poll, selects once and stops before issuing a link", async () => {
  const { step } = await connect();
  respond(list(), added());
  const start = await pending(step);
  expect(start.progress).toBe(0);
  expect(request).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(start)).not.toMatch(/transfer|Series|Sky Courier|fictional/);
  respond(Response.json(waiting), selected());
  const first = await pending(step, start.state);
  expect(request).toHaveBeenCalledTimes(5);
  respond(
    Response.json(waiting),
    Response.json({ ...done, status: "downloading", progress: 61 }),
    Response.json(done),
  );
  const second = await pending(step, first.state);
  const third = await pending(step, second.state);
  expect(third.progress).toBe(61);
  expect(await step(candidate, signal, third.state)).toEqual({ ready: true, candidate });
  expect(calls()).toEqual([
    ["user", undefined],
    ["torrents?limit=5000", undefined],
    ["torrents/addMagnet", { magnet: "magnet:?xt=urn:btih:" + candidate.hash }],
    ["torrents/info/transfer", undefined],
    ["torrents/selectFiles/transfer", { files: "7" }],
    ["torrents/info/transfer", undefined],
    ["torrents/info/transfer", undefined],
    ["torrents/info/transfer", undefined],
  ]);
});

it.each(["magnet_conversion", "queued", "downloading", "compressing", "uploading", "downloaded"])(
  "reuses a matching %s transfer without a write or fresh seeds",
  async (status) => {
    const { step } = await connect();
    const choice = { ...candidate, seeders: null, observedAt: null };
    respond(list([{ ...row, status }]), Response.json(done));
    const { state } = await pending(step, undefined, choice);
    expect(request).toHaveBeenCalledTimes(2);
    expect(await step(choice, signal, state)).toEqual({ ready: true, candidate: choice });
    expect(calls().slice(1)).toEqual([
      ["torrents?limit=5000", undefined],
      ["torrents/info/transfer", undefined],
    ]);
  },
);

it.each([
  list([], 1),
  Response.json([]),
  list([{ ...row, status: "waiting_files_selection" }]),
  list([{ ...row, status: "error" }]),
  list([row, { ...row, id: "another" }]),
  list([row, { ...row, hash: "b".repeat(40) }]),
])(
  "refuses an incomplete or ambiguous inventory or unusable preexisting transfer %#",
  async (inventory) => {
    const { step } = await connect();
    respond(inventory);
    await expect(step(candidate, signal)).rejects.toMatchObject({ code: "conflict" });
    expect(request).toHaveBeenCalledTimes(2);
  },
);

it("never selects when a preexisting transfer later waits for file selection", async () => {
  const { step } = await connect();
  respond(list([{ ...row, status: "magnet_conversion" }]), Response.json(waiting));
  const { state } = await pending(step);
  await expect(step(candidate, signal, state)).rejects.toMatchObject({ code: "conflict" });
  expect(request).toHaveBeenCalledTimes(3);
});

it("requires evidence before adding and rejects a reused transfer identifier", async () => {
  const { step } = await connect();
  respond(list());
  await expect(step({ ...candidate, seeders: 4 }, signal)).rejects.toMatchObject({
    code: "unsafe",
  });
  expect(request).toHaveBeenCalledTimes(2);
  respond(list([{ ...row, hash: "c".repeat(40) }]), added());
  await expect(step(candidate, signal)).rejects.toMatchObject({ code: "conflict" });
  expect(request).toHaveBeenCalledTimes(4);
});

it("accepts the preparation threshold from an undated report", async () => {
  const { step } = await connect();
  const choice = { ...candidate, seeders: null, observedAt: null, reportedSeeders: 5 };
  respond(list(), added());
  await pending(step, undefined, choice);
  expect(calls().at(-1)?.[0]).toBe("torrents/addMagnet");
});

it.each([{ bytes: 0 }, { bytes: 1.5 }, { filename: "../file.mp4" }, { hash: "invalid" }])(
  "refuses malformed file identity before starting a transfer %#",
  async (invalid) => {
    const { step } = await connect();
    await expect(step({ ...candidate, ...invalid }, signal)).rejects.toMatchObject({
      code: "unsafe",
    });
    expect(request).toHaveBeenCalledTimes(1);
  },
);

it.each([
  { ...waiting, id: "another" },
  { ...waiting, hash: "d".repeat(40) },
  { ...waiting, files: [{ ...file, path: "/other.mkv" }] },
  { ...waiting, files: [{ ...file, bytes: 1 }] },
  { ...waiting, files: [file, { ...file, id: 8, path: "/episode.mp4" }] },
  { ...waiting, files: [file, { ...file, id: 8, selected: 1, path: "/subs.srt" }] },
  { ...done, progress: 99 },
  { ...done, links: [] },
  { ...done, files: [file] },
])("refuses inconsistent details or a pack before selection and readiness %#", async (details) => {
  const { step } = await connect();
  respond(list(), added(), Response.json(details));
  const { state } = await pending(step);
  await expect(step(candidate, signal, state)).rejects.toMatchObject({ code: "unsafe" });
  expect(request).toHaveBeenCalledTimes(4);
});

it.each([{ id: 8 }, { bytes: 1201 }, { path: "/Other/" + candidate.filename }])(
  "rejects a changed selected file %# even if discovery lacked size",
  async (change) => {
    const { step } = await connect();
    const choice = { ...candidate, bytes: null };
    respond(
      list(),
      added(),
      Response.json(waiting),
      selected(),
      Response.json({ ...done, files: [{ ...file, ...change, selected: 1 }] }),
    );
    const start = await pending(step, undefined, choice);
    const chosen = await pending(step, start.state, choice);
    await expect(step(choice, signal, chosen.state)).rejects.toMatchObject({ code: "unsafe" });
    expect(request).toHaveBeenCalledTimes(6);
  },
);

it("binds the pending state to its original client and file", async () => {
  const { step } = await connect();
  const other = await connect();
  respond(list(), added());
  const { state } = await pending(step);
  await expect(other.step(candidate, signal, state)).rejects.toMatchObject({ code: "unsafe" });
  await expect(step(candidate, signal, { ...state })).rejects.toMatchObject({ code: "unsafe" });
  await expect(step({ ...candidate, fileIndex: 1 }, signal, state)).rejects.toMatchObject({
    code: "unsafe",
  });
  expect(request).toHaveBeenCalledTimes(4);
  respond(Response.json(waiting), selected());
  await pending(step, state);
  await expect(step(candidate, signal, state)).rejects.toMatchObject({ code: "unsafe" });
  expect(request).toHaveBeenCalledTimes(6);
});

it("serializes the inventory check and add across clients for one hash", async () => {
  const { step } = await connect();
  const other = await connect();
  respond(list(), added());
  const first = pending(step);
  await expect(other.step(candidate, signal)).rejects.toMatchObject({ code: "conflict" });
  await first;
  respond(list([row]));
  await pending(other.step);
  expect(request).toHaveBeenCalledTimes(5);
});

it.each(["add", "select"])(
  "requires reconciliation after an interrupted %s and blocks any replay or delivery",
  async (action) => {
    const { client, step } = await connect();
    let state: TransferState | undefined;
    respond(list());
    if (action === "select") {
      respond(added(), Response.json(waiting));
      state = (await pending(step)).state;
    }
    request.mockRejectedValueOnce(new TypeError("offline"));
    await expect(step(candidate, signal, state)).rejects.toMatchObject({ code: "reconcile" });
    const count = request.mock.calls.length;
    await expect(step(candidate, signal)).rejects.toMatchObject({ code: "reconcile" });
    await expect(client.deliver(candidate, signal)).rejects.toMatchObject({ code: "reconcile" });
    expect(request).toHaveBeenCalledTimes(count);
  },
);

it.each(["abandoned", "read failed", "converting"])(
  "recovers an acknowledged add after %s only via fresh inventory and exact file selection",
  async (reason) => {
    const { client, step } = await connect();
    respond(list(), added());
    const start = await pending(step);
    if (reason === "read failed") {
      request.mockRejectedValueOnce(new TypeError("offline"));
      await expect(step(candidate, signal, start.state)).rejects.toMatchObject({
        code: "unavailable",
      });
    }
    const existing = reason === "converting" ? { ...row, status: "magnet_conversion" } : waiting;
    const excluded = new Set<string>();
    respond(
      list([existing]),
      list([existing]),
      Response.json(waiting),
      selected(),
      Response.json(done),
    );
    await client.readyChoices([candidate], signal, excluded);
    expect(excluded.has(candidate.hash)).toBe(false);
    const reopened = await pending(step);
    const chosen = await pending(step, reopened.state);
    expect(await step(candidate, signal, chosen.state)).toEqual({ ready: true, candidate });
    expect(calls().filter(([, body]) => body)).toEqual([
      ["torrents/addMagnet", { magnet: "magnet:?xt=urn:btih:" + candidate.hash }],
      ["torrents/selectFiles/transfer", { files: "7" }],
    ]);
  },
);

it("never repeats an acknowledged selection when reopening a lagging waiting entry", async () => {
  const { step } = await connect();
  respond(list(), added(), Response.json(waiting), selected());
  const started = await pending(step);
  await pending(step, started.state);
  respond(list([waiting]), Response.json(waiting), Response.json(done));
  const reopened = await pending(step);
  const delayed = await pending(step, reopened.state);
  expect(await step(candidate, signal, delayed.state)).toEqual({ ready: true, candidate });
  expect(calls().filter(([url]) => url === "torrents/selectFiles/transfer")).toHaveLength(1);
});

it("rejects a changed provider file even across a lost continuation", async () => {
  const { step } = await connect();
  respond(list(), added(), Response.json(waiting), selected());
  const started = await pending(step);
  await pending(step, started.state);
  respond(
    list([{ ...row, status: "downloading" }]),
    Response.json({ ...done, files: [{ ...file, id: 9, selected: 1 }] }),
  );
  const reopened = await pending(step);
  await expect(step(candidate, signal, reopened.state)).rejects.toMatchObject({ code: "unsafe" });
});

it("never treats another grant, transfer, candidate or expired proof as ownership", async () => {
  const { client, step } = await connect();
  const other = await connect();
  respond(list(), added());
  const started = await pending(step);
  const excluded = new Set<string>();
  respond(list([waiting]));
  await other.client.readyChoices([candidate], signal, excluded);
  expect(excluded.has(candidate.hash)).toBe(true);
  respond(list([waiting]), list([{ ...waiting, id: "new" }]), list([waiting]));
  await expect(other.step(candidate, signal)).rejects.toMatchObject({ code: "conflict" });
  await expect(step(candidate, signal)).rejects.toMatchObject({ code: "conflict" });
  await expect(step({ ...candidate, fileIndex: 1 }, signal)).rejects.toMatchObject({
    code: "conflict",
  });
  vi.advanceTimersByTime(600000);
  excluded.clear();
  respond(list([waiting]), list([waiting]), Response.json(waiting));
  await client.readyChoices([candidate], signal, excluded);
  expect(excluded.has(candidate.hash)).toBe(true);
  await expect(step(candidate, signal)).rejects.toMatchObject({ code: "conflict" });
  await expect(step(candidate, signal, started.state)).rejects.toMatchObject({ code: "conflict" });
  expect(calls().filter(([, body]) => body)).toHaveLength(1);
});

it("never adds twice when a newly acknowledged transfer is missing from inventory", async () => {
  const { step } = await connect();
  respond(list(), added(), list());
  await pending(step);
  await expect(step(candidate, signal)).rejects.toMatchObject({ code: "conflict" });
  expect(calls().filter(([, body]) => body)).toHaveLength(1);
});

it("stops a recovered selection if the new confirmation is cancelled", async () => {
  const { step } = await connect();
  respond(list(), added(), list([waiting]));
  await pending(step);
  const reopened = await pending(step);
  const controller = new AbortController();
  request.mockImplementationOnce(() => {
    controller.abort();
    return Promise.resolve(Response.json(waiting));
  });
  await expect(step(candidate, controller.signal, reopened.state)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(calls().filter(([, body]) => body)).toHaveLength(1);
});

it("bounds outstanding acknowledged adds and releases capacity after expiry", async () => {
  const { step } = await connect();
  for (let index = 0; index < 32; index++) {
    respond(list(), Response.json({ id: "transfer" + String(index) }, { status: 201 }));
    await pending(step, undefined, { ...candidate, hash: index.toString(16).padStart(40, "0") });
  }
  respond(list());
  await expect(step(candidate, signal)).rejects.toMatchObject({ code: "conflict" });
  expect(calls().filter(([, body]) => body)).toHaveLength(32);
  vi.advanceTimersByTime(600000);
  respond(list(), added());
  await pending(step);
});

it("uses confirmed bytes for delivery when discovery omitted the size", async () => {
  const { client, step } = await connect();
  const choice = { ...candidate, bytes: null };
  respond(list(), added(), Response.json(waiting), selected(), Response.json(done));
  const started = await pending(step, undefined, choice);
  const chosen = await pending(step, started.state, choice);
  const completed = await step(choice, signal, chosen.state);
  if (!completed.ready) throw Error("Expected a verified file");
  expect(completed.candidate).toEqual(candidate);
  respond(list([row]), Response.json({ ...done, files: [{ ...file, selected: 1, bytes: 1201 }] }));
  await expect(client.deliver(completed.candidate, signal)).rejects.toMatchObject({
    code: "unsafe",
  });
  expect(calls().some(([url]) => url === "unrestrict/link")).toBe(false);
});
