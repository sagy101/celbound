import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import type { RealDebrid } from "../../integrations/real-debrid/client";
import { RealDebridError } from "../../integrations/real-debrid/transport";
import type { VideoCandidate } from "../../lib/cinema";
import { cinemaSelected } from "../../tests/cinema-fixture";
import { deferred } from "../../tests/deferred";
import { recordSelection } from "../research/cinema-selection.server";
import { currentChoice, search } from "./flow.server";
import { bindChoice } from "./launch.server";
import { remoteDeliver, remoteSearch, remotePrepare } from "./remote-flow.server";
import { getRemote } from "./remote-session.server";
import type { Choice } from "./requests";

vi.mock("../research/cinema-selection.server", () => ({
  selectionPeriod: () => "active",
  recordSelection: vi.fn(),
}));
vi.mock("./flow.server", () => ({ search: vi.fn(), currentChoice: vi.fn() }));
vi.mock("./remote-session.server", () => ({ getRemote: vi.fn(), connectRemote: vi.fn() }));

const owner = "1".repeat(64);
const title = "Sky Courier · The Old Hangar";
const unsafe = { ok: false, error: "unsafe" };
const target = cinemaSelected;
const hint: VideoCandidate = {
  hash: "a".repeat(40),
  fileIndex: 2,
  filename: "Sky.Courier.2024.S01E02.1080p.webm",
  bytes: null,
  observedAt: null,
  seeders: null,
};
const ready = { ...hint, bytes: 42000 };
const other = { ...ready, hash: "b".repeat(40), bytes: 21000 };
const pending = { ...hint, hash: "c".repeat(40) };
const media = {
  bytes: ready.bytes,
  cut: createHash("sha256")
    .update([ready.hash, ready.fileIndex, ready.bytes].join(":"))
    .digest("hex"),
  url: "https://fictional.download.real-debrid.com/example",
};

function fixture() {
  const signal = new AbortController().signal;
  const client = {
    signal: new AbortController().signal,
    ready: vi.fn<RealDebrid["ready"]>(),
    readyChoices: vi.fn<RealDebrid["readyChoices"]>().mockResolvedValue([other, ready]),
    prepareStep: vi.fn<NonNullable<RealDebrid["prepareStep"]>>(),
    prepare: vi.fn<RealDebrid["prepare"]>(),
    deliver: vi.fn<RealDebrid["deliver"]>().mockResolvedValue(media),
    disconnect: vi.fn<RealDebrid["disconnect"]>(),
  } satisfies RealDebrid;
  vi.mocked(getRemote).mockReturnValue(client);
  vi.mocked(currentChoice).mockReturnValue(true);
  const files = [hint, pending, other].map((candidate) => ({
    candidate,
    choice: bindChoice(owner, target, candidate),
  }));
  vi.mocked(search).mockResolvedValue({ status: "matches", title, files });
  return { client, signal };
}

afterEach(() => {
  vi.resetAllMocks();
});

async function offers(signal: AbortSignal) {
  const result = await remoteSearch(owner, target, signal);
  if (!result.ok || result.value.status !== "matches") throw Error("Expected ready choices");
  return result.value;
}

async function selected(signal: AbortSignal) {
  const choice = (await offers(signal)).files[1]?.choice;
  if (!choice) throw Error("Expected the second release");
  return structuredClone(choice);
}

it("offers only ready files in provider order, signing the confirmed byte count", async () => {
  const { client, signal } = fixture();
  const result = await offers(signal);
  expect(result.title).toBe(title);
  expect(result.files.map((file) => file.candidate)).toEqual([other, ready]);
  for (const { candidate, choice } of result.files) {
    expect(choice).toEqual(bindChoice(owner, target, candidate, choice.issued));
  }
  expect(JSON.stringify(result)).not.toContain(media.url);
  expect(client.prepare).not.toHaveBeenCalled();
  expect(client.deliver).not.toHaveBeenCalled();
});

it("leaves an empty list when none are ready and never prepares an indexed file", async () => {
  const { client, signal } = fixture();
  client.readyChoices.mockResolvedValue([]);
  expect((await offers(signal)).files).toEqual([]);
  const choice = bindChoice(owner, target, pending);
  expect(await remoteDeliver(owner, choice, signal)).toEqual(unsafe);
  expect(client.prepare).not.toHaveBeenCalled();
  expect(client.deliver).not.toHaveBeenCalled();
});

it("passes a stale lookup through without checking the provider", async () => {
  const { client, signal } = fixture();
  vi.mocked(search).mockResolvedValue({ status: "stale" });
  expect(await remoteSearch(owner, target, signal)).toEqual({
    ok: true,
    value: { status: "stale" },
  });
  expect(client.readyChoices).not.toHaveBeenCalled();
});

it("consumes the whole offer before the chosen delivery settles", async () => {
  const { client, signal } = fixture();
  const { files } = await offers(signal);
  const [sibling, chosen] = files;
  if (!sibling || !chosen) throw Error("Expected two releases");
  const choice = structuredClone(chosen.choice);
  const first = remoteDeliver(owner, choice, signal);
  const duplicate = remoteDeliver(owner, choice, signal);
  expect(await first).toEqual({ ok: true, value: media });
  expect(await duplicate).toEqual(unsafe);
  expect(await remoteDeliver(owner, sibling.choice, signal)).toEqual(unsafe);
  expect(client.deliver).toHaveBeenCalledOnce();
  expect(currentChoice).toHaveBeenCalledWith(owner, choice);
  expect(client.deliver.mock.calls[0]?.[0]).toEqual(ready);
  expect(client.prepare).not.toHaveBeenCalled();
});

it("invalidates earlier offers when a later search finds no ready files", async () => {
  const { client, signal } = fixture();
  const choice = await selected(signal);
  client.readyChoices.mockResolvedValue([]);
  await offers(signal);
  expect(await remoteDeliver(owner, choice, signal)).toEqual(unsafe);
  expect(client.deliver).not.toHaveBeenCalled();
});

it("discards a late lookup without replacing the newer menu", async () => {
  const { client, signal } = fixture();
  const started = deferred<undefined>();
  const late = deferred<VideoCandidate[]>();
  client.readyChoices.mockImplementationOnce(() => {
    started.resolve(undefined);
    return late.promise;
  });
  const first = remoteSearch(owner, target, signal);
  await started.promise;
  const current = await selected(signal);
  late.resolve([other]);
  expect(await first).toEqual({ ok: false, error: "cancelled" });
  expect(await remoteDeliver(owner, current, signal)).toEqual({ ok: true, value: media });
  expect(client.deliver).toHaveBeenCalledOnce();
});

it("never publishes a cancelled lookup or starts a cancelled delivery", async () => {
  const { client, signal } = fixture();
  const cancelled = new AbortController();
  client.readyChoices.mockImplementationOnce(() => {
    cancelled.abort();
    return Promise.resolve([ready]);
  });
  const stopped = { ok: false, error: "cancelled" };
  expect(await remoteSearch(owner, target, cancelled.signal)).toEqual(stopped);
  const choice = await selected(signal);
  expect(await remoteDeliver(owner, choice, cancelled.signal)).toEqual(stopped);
  expect(client.deliver).not.toHaveBeenCalled();
});

it("rejects an offer after reconnecting even with the same owner", async () => {
  const { client, signal } = fixture();
  const choice = await selected(signal);
  const replacement = fixture();
  expect(await remoteDeliver(owner, choice, replacement.signal)).toEqual(unsafe);
  expect(client.deliver).not.toHaveBeenCalled();
  expect(replacement.client.deliver).not.toHaveBeenCalled();
});

it("checks the owner and the current episode again before generating a link", async () => {
  const { client, signal } = fixture();
  const choice = await selected(signal);
  expect(await remoteDeliver("2".repeat(64), choice, signal)).toEqual(unsafe);
  const next = await selected(signal);
  vi.mocked(currentChoice).mockReturnValue(false);
  expect(await remoteDeliver(owner, next, signal)).toEqual(unsafe);
  expect(client.deliver).not.toHaveBeenCalled();
});

it.each([
  { hash: pending.hash },
  { fileIndex: 3 },
  { bytes: null },
  { bytes: ready.bytes + 1 },
  { target: { ...target, episodeId: 31111 } },
  { issued: 1 },
  { proof: "d".repeat(64) },
] satisfies Partial<Choice>[])("refuses changed signed fields %j", async (change) => {
  const { client, signal } = fixture();
  const choice = { ...(await selected(signal)), ...change };
  expect(await remoteDeliver(owner, choice, signal)).toEqual(unsafe);
  expect(client.deliver).not.toHaveBeenCalled();
});

it.each([
  { hash: "e".repeat(40) },
  { fileIndex: 4 },
  { filename: "Wrong.S01E03.webm" },
  { bytes: other.bytes + 1 },
])("never offers a ready file inconsistent with discovery %j", async (change) => {
  const { client, signal } = fixture();
  client.readyChoices.mockResolvedValue([{ ...other, ...change }]);
  expect(await remoteSearch(owner, target, signal)).toEqual(unsafe);
  expect(client.deliver).not.toHaveBeenCalled();
});

it("withholds the entire menu if the provider cannot confirm a file size", async () => {
  const { client, signal } = fixture();
  client.readyChoices.mockResolvedValue([other, hint]);
  expect(await remoteSearch(owner, target, signal)).toEqual(unsafe);
  expect(client.deliver).not.toHaveBeenCalled();
});

it("retains only the safe provider error and prevents replay after an uncertain write", async () => {
  const { client, signal } = fixture();
  const choice = await selected(signal);
  client.deliver.mockRejectedValueOnce(new RealDebridError("reconcile"));
  expect(await remoteDeliver(owner, choice, signal)).toEqual({ ok: false, error: "reconcile" });
  expect(await remoteDeliver(owner, choice, signal)).toEqual(unsafe);
  expect(client.deliver).toHaveBeenCalledOnce();
});

it("strips arbitrary exception details from both operations", async () => {
  const { client, signal } = fixture();
  client.readyChoices.mockRejectedValueOnce(Error(media.url));
  expect(await remoteSearch(owner, target, signal)).toEqual({ ok: false, error: "unavailable" });
  const choice = await selected(signal);
  client.deliver.mockRejectedValueOnce(Error(media.url));
  expect(await remoteDeliver(owner, choice, signal)).toEqual({ ok: false, error: "unavailable" });
});

async function seeded() {
  const { client, signal } = fixture();
  const candidates = [hint, other, pending].map((file, index) => ({
    ...file,
    reportedSeeders: [12, 18, 1][index] ?? 0,
  }));
  vi.mocked(search).mockResolvedValue({
    status: "matches",
    title,
    files: candidates.map((candidate) => ({
      candidate,
      choice: bindChoice(owner, target, candidate),
    })),
  });
  client.readyChoices.mockResolvedValue([]);
  const state = { progress: 10 };
  client.prepareStep
    .mockResolvedValueOnce({ ready: false, progress: 10, state })
    .mockResolvedValueOnce({ ready: true, candidate: ready });
  const { files } = await offers(signal);
  const [first, second] = files;
  if (!first || !second) throw Error("Expected two seeded choices");
  return { client, signal, first, second, state, files };
}

it("keeps search read-only, consumes one seeded selection and requires verified readiness before issuing", async () => {
  const { client, signal, first, second, state, files } = await seeded();
  expect(files.map((f) => f.candidate.hash)).toEqual([other.hash, hint.hash]);
  expect(files.every((f) => f.preparable)).toBe(true);
  expect(vi.mocked(recordSelection).mock.calls.map((c) => c[4])).toEqual([null]);
  expect(client.prepareStep).not.toHaveBeenCalled();
  expect(await remoteDeliver(owner, second.choice, signal)).toEqual(unsafe);
  const initial = remotePrepare(owner, second.choice, signal);
  expect(await remotePrepare(owner, second.choice, signal)).toEqual(unsafe);
  expect(await initial).toEqual({ ok: true, value: { progress: 10, ready: false } });
  expect(await remotePrepare(owner, first.choice, signal)).toEqual(unsafe);
  expect(await remoteDeliver(owner, second.choice, signal)).toEqual(unsafe);
  expect(await remotePrepare(owner, second.choice, signal)).toEqual({
    ok: true,
    value: { progress: 100, ready: true },
  });
  expect(client.prepareStep.mock.calls[1]?.[2]).toBe(state);
  expect(await remotePrepare(owner, second.choice, signal)).toEqual(unsafe);
  expect(client.deliver).not.toHaveBeenCalled();
  expect(await remoteDeliver(owner, second.choice, signal)).toEqual({ ok: true, value: media });
  expect(client.deliver.mock.calls[0]?.[0].bytes).toBe(ready.bytes);
  expect(vi.mocked(recordSelection).mock.calls.map((c) => c[4])).toEqual([null, 2]);
  expect(await remoteDeliver(owner, second.choice, signal)).toEqual(unsafe);
  expect(client.deliver).toHaveBeenCalledOnce();
});

it("never upgrades ready Play to a transfer or starts one for a changed episode", async () => {
  const { signal, client } = fixture();
  expect(await remotePrepare(owner, await selected(signal), signal)).toEqual(unsafe);
  expect(client.prepareStep).not.toHaveBeenCalled();
  const selection = await seeded();
  expect(
    await remotePrepare(owner, { ...selection.first.choice, hash: pending.hash }, selection.signal),
  ).toEqual(unsafe);
  vi.mocked(currentChoice).mockReturnValue(false);
  expect(await remotePrepare(owner, selection.first.choice, selection.signal)).toEqual(unsafe);
  expect(selection.client.prepareStep).not.toHaveBeenCalled();
});

it("forgets a failed preparation and never replays a lost write", async () => {
  const { client, signal, first } = await seeded();
  client.prepareStep.mockReset().mockRejectedValue(new RealDebridError("reconcile"));
  expect(await remotePrepare(owner, first.choice, signal)).toEqual({
    ok: false,
    error: "reconcile",
  });
  expect(await remotePrepare(owner, first.choice, signal)).toEqual(unsafe);
  expect(client.prepareStep).toHaveBeenCalledOnce();
});

it("suppresses known invalid inventory before proposing seeded transfers", async () => {
  const { client, signal } = fixture();
  client.readyChoices.mockImplementation((_files, _signal, excluded) => {
    excluded?.add(pending.hash);
    return Promise.resolve([]);
  });
  const candidate = { ...pending, reportedSeeders: 99 };
  vi.mocked(search).mockResolvedValue({
    status: "matches",
    title,
    files: [{ candidate, choice: bindChoice(owner, target, candidate) }],
  });
  expect((await offers(signal)).files).toHaveLength(0);
});
