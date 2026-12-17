import { expect, it, onTestFinished, vi } from "vitest";
import { cinemaSelected } from "../../tests/cinema-fixture";
import { bindChoice } from "./launch.server";
import { remoteClient } from "./remote-client";

const issue = vi.hoisted(() => vi.fn());
const prepare = vi.hoisted(() => vi.fn());
vi.mock("./commands", () => ({
  connectHosted: () => Promise.resolve({ ok: true, value: true }),
  prepareHosted: prepare,
  deliverHosted: issue,
}));

const choice = bindChoice("fixture", cinemaSelected, {
  hash: "a".repeat(40),
  fileIndex: 0,
  bytes: 123,
});
const media = { bytes: 123, cut: "a".repeat(64), url: "https://test.real-debrid.com/video" };

async function deliver() {
  const signal = new AbortController().signal;
  const client = await remoteClient({ "x-cinema-tab": "fixture" }, signal);
  try {
    return await client.issue(choice, signal);
  } finally {
    client.disconnect();
    expect(issue).toHaveBeenCalledOnce();
    issue.mockClear();
  }
}

it.each([
  undefined,
  null,
  { error: "Bad Gateway" },
  { ok: false, error: "proxy" },
  { ok: false, error: "file-refused" },
  { ok: true },
  { ok: true, value: { ...media, bytes: 0 } },
  { ok: true, value: { ...media, url: "https://example.org/video" } },
  { ok: true, value: { ...media, cut: "unexpected" } },
])("warns about a possible charge after an unrecognized reply %j", async (result) => {
  issue.mockResolvedValueOnce(result);
  await expect(deliver()).rejects.toMatchObject({ code: "reconcile" });
});

it("retains a definitive provider failure and accepts a complete delivery", async () => {
  issue.mockResolvedValueOnce({ ok: false, error: "rate-limit" });
  await expect(deliver()).rejects.toMatchObject({ code: "rate-limit" });
  issue.mockResolvedValueOnce({ ok: true, value: media });
  await expect(deliver()).resolves.toEqual(media);
});

const pending = { ok: true, value: { ready: false, progress: 21.5 } };
const ready = { ok: true, value: { ready: true, progress: 100 } };

async function transfer() {
  vi.useFakeTimers();
  const controller = new AbortController();
  const { signal } = controller;
  const headers = { "x-cinema-tab": "test-tab" };
  const client = await remoteClient(headers, signal);
  const progress = vi.fn<(percent: number) => void>();
  onTestFinished(() => {
    client.disconnect();
    issue.mockReset();
    prepare.mockReset();
    vi.useRealTimers();
  });
  return {
    client,
    headers,
    controller,
    progress,
    start: () => client.prepareAndIssue(choice, signal, progress),
  };
}

it("polls only confirmed pending steps three seconds apart and issues once on ready", async () => {
  const { start, headers, progress } = await transfer();
  prepare.mockResolvedValueOnce(pending).mockResolvedValueOnce(ready);
  issue.mockResolvedValueOnce({ ok: true, value: media });
  const result = start();
  await vi.advanceTimersByTimeAsync(2999);
  expect(progress.mock.calls).toEqual([[21.5]]);
  expect(prepare).toHaveBeenCalledOnce();
  expect(issue).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await expect(result).resolves.toEqual(media);
  expect(progress.mock.calls).toEqual([[21.5], [100]]);
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(issue).toHaveBeenCalledOnce();
  for (const [command] of [...prepare.mock.calls, ...issue.mock.calls])
    expect(command).toMatchObject({ headers, data: choice });
});

it("stops after forty pending steps without issuing or retrying", async () => {
  const { start, progress } = await transfer();
  prepare.mockResolvedValue(pending);
  const result = expect(start()).rejects.toMatchObject({ code: "timeout" });
  await vi.advanceTimersByTimeAsync(120000);
  await result;
  expect(prepare).toHaveBeenCalledTimes(40);
  expect(progress).toHaveBeenCalledTimes(40);
  expect(issue).not.toHaveBeenCalled();
});

it.each(["cancel", "disconnect"])("clears a pending transfer delay on %s", async (reason) => {
  const { client, controller, start } = await transfer();
  prepare.mockResolvedValueOnce(pending).mockResolvedValueOnce(ready);
  const result = expect(start()).rejects.toMatchObject({ code: "cancelled" });
  await vi.advanceTimersByTimeAsync(1);
  if (reason === "cancel") controller.abort();
  else client.disconnect();
  await result;
  await vi.advanceTimersByTimeAsync(3000);
  expect(prepare).toHaveBeenCalledOnce();
  expect(issue).not.toHaveBeenCalled();
});

it("refuses pre-cancellation and never issues after cancellation in the progress callback", async () => {
  const { controller, start, progress } = await transfer();
  prepare.mockResolvedValueOnce(ready);
  progress.mockImplementationOnce(() => {
    controller.abort();
  });
  await expect(start()).rejects.toMatchObject({ code: "cancelled" });
  await expect(start()).rejects.toMatchObject({ code: "cancelled" });
  expect(prepare).toHaveBeenCalledOnce();
  expect(issue).not.toHaveBeenCalled();
});

it.each([
  undefined,
  { ok: false, error: "unexpected" },
  { ok: false, error: "file-refused", detail: "private" },
  { ok: true, value: { ready: "yes", progress: 100 } },
  { ok: true, value: { ready: true, progress: 99 } },
  { ok: true, value: { ready: false, progress: -1 } },
  { ok: true, value: { ready: false, progress: 101 } },
  { ok: true, value: { ...ready.value, extra: "untrusted" } },
])("never replays an unrecognized preparation reply %#", async (reply) => {
  const { client, controller, progress, start } = await transfer();
  prepare.mockResolvedValueOnce(reply);
  await expect(start()).rejects.toMatchObject({ code: "reconcile" });
  await expect(start()).rejects.toMatchObject({ code: "reconcile" });
  await expect(client.issue(choice, controller.signal)).rejects.toMatchObject({
    code: "reconcile",
  });
  expect(prepare).toHaveBeenCalledOnce();
  expect(progress).not.toHaveBeenCalled();
  expect(issue).not.toHaveBeenCalled();
});

it("blocks a concurrent start and reconciles a lost follow-up reply without retry", async () => {
  const { start } = await transfer();
  prepare.mockResolvedValueOnce(pending).mockRejectedValueOnce(Error("private detail"));
  const result = expect(start()).rejects.toMatchObject({ code: "reconcile", message: "reconcile" });
  await expect(start()).rejects.toMatchObject({ code: "conflict" });
  await vi.advanceTimersByTimeAsync(9000);
  await result;
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(issue).not.toHaveBeenCalled();
});

it("requires reconciliation after cancellation interrupts a preparation POST", async () => {
  const { start, controller, progress } = await transfer();
  prepare.mockImplementationOnce(({ signal }: { signal: AbortSignal }) => {
    controller.abort();
    return signal.aborted ? Promise.reject(Error("interrupted")) : Promise.resolve(ready);
  });
  await expect(start()).rejects.toMatchObject({ code: "reconcile" });
  expect(prepare).toHaveBeenCalledOnce();
  expect(progress).not.toHaveBeenCalled();
  expect(issue).not.toHaveBeenCalled();
});

it("never reissues after losing the link response for a completed transfer", async () => {
  const { start } = await transfer();
  prepare.mockResolvedValueOnce(ready);
  issue.mockRejectedValueOnce(Error("lost link"));
  await expect(start()).rejects.toMatchObject({ code: "reconcile" });
  await expect(start()).rejects.toMatchObject({ code: "reconcile" });
  expect(prepare).toHaveBeenCalledOnce();
  expect(issue).toHaveBeenCalledOnce();
});

it("preserves a definitive refusal and retires the client on authorization loss", async () => {
  const { client, start } = await transfer();
  prepare.mockResolvedValueOnce({ ok: false, error: "authorization" });
  await expect(start()).rejects.toMatchObject({ code: "authorization" });
  expect(client.signal.aborted).toBe(true);
  expect(prepare).toHaveBeenCalledOnce();
  expect(issue).not.toHaveBeenCalled();
});

it.each([
  "file-refused",
  "transfer-limit",
  "network-refused",
  "transfer-invalid",
  "traffic-exhausted",
  "file-unavailable",
])("reports %s once and blocks all further writes until reconnect", async (error) => {
  const { client, controller, start, progress, headers } = await transfer();
  prepare.mockResolvedValueOnce({ ok: false, error });
  await expect(start()).rejects.toMatchObject({ code: error, message: error });
  await vi.advanceTimersByTimeAsync(9000);
  await expect(start()).rejects.toMatchObject({ code: "reconcile" });
  await expect(client.issue(choice, controller.signal)).rejects.toMatchObject({
    code: "reconcile",
  });
  expect(prepare).toHaveBeenCalledOnce();
  expect(progress).not.toHaveBeenCalled();
  expect(issue).not.toHaveBeenCalled();
  client.disconnect();

  const next = await remoteClient(headers, controller.signal);
  issue.mockResolvedValueOnce({ ok: true, value: media });
  await expect(next.issue(choice, controller.signal)).resolves.toEqual(media);
  next.disconnect();
});

it("treats a creation refusal on a later preparation step as an ambiguous write", async () => {
  const { start } = await transfer();
  prepare
    .mockResolvedValueOnce(pending)
    .mockResolvedValueOnce({ ok: false, error: "file-refused" });
  const result = expect(start()).rejects.toMatchObject({ code: "reconcile" });
  await vi.advanceTimersByTimeAsync(3000);
  await result;
  await expect(start()).rejects.toMatchObject({ code: "reconcile" });
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(issue).not.toHaveBeenCalled();
});
