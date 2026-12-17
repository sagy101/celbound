import { expect, it, vi } from "vitest";
import { cinemaSelected } from "../../tests/cinema-fixture";
import { bindChoice } from "./launch.server";
import { remoteClient } from "./remote-client";

const issue = vi.hoisted(() => vi.fn());
vi.mock("./commands", () => ({
  connectHosted: () => Promise.resolve({ ok: true, value: true }),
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
