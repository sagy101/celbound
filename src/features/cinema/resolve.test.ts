import { expect, it, onTestFinished, vi } from "vitest";
import { cinemaSelected } from "../../tests/cinema-fixture";
import { defaultPlaybackPreferences } from "../settings/playback-preferences";
import type { Device } from "./connection";
import { bindChoice } from "./launch.server";
import { remoteClient } from "./remote-client";
import { resolveEpisode, deliverEpisode } from "./resolve";
import { rememberTracks } from "./track-evidence";

const { find, check, prepare, deliver, launch } = vi.hoisted(() => ({
  find: vi.fn(),
  check: vi.fn(),
  prepare: vi.fn(),
  deliver: vi.fn(),
  launch: vi.fn(),
}));
vi.mock("./commands", () => ({
  connectHosted: () => Promise.resolve({ ok: true, value: true }),
  findHosted: find,
  checkChoice: check,
  prepareHosted: prepare,
  deliverHosted: deliver,
  startEpisode: launch,
}));
vi.mock("./player/media-screen", () => ({
  openScreen: (signal: AbortSignal) => Promise.resolve({ signal, check: vi.fn(), remove: vi.fn() }),
}));

const candidate = {
  hash: "b".repeat(40),
  fileIndex: 0,
  bytes: 123,
  filename: "Fictional.S01E02.webm",
  seeders: 10,
  observedAt: 1,
};
const choice = bindChoice("fixture", cinemaSelected, candidate);
const ready = { candidate, choice };
const transfer = { ...ready, preparable: true };
const media = {
  bytes: candidate.bytes,
  cut: "d".repeat(64),
  url: "https://test.real-debrid.com/video",
};

async function connection() {
  const signal = new AbortController().signal;
  const headers = { "x-cinema-tab": "fictional" };
  const client = await remoteClient(headers, signal);
  const device: Device = {
    client,
    headers,
    tracks: rememberTracks(client.signal),
    preferences: defaultPlaybackPreferences,
    positions: [],
  };
  onTestFinished(() => {
    client.disconnect();
    vi.resetAllMocks();
  });
  return { device, signal };
}

it.each(["ready", "preparable"])(
  "waits for confirmation before a hosted %s delivery",
  async (action) => {
    const { device, signal } = await connection();
    const files = [action === "preparable" ? transfer : ready];
    find.mockResolvedValueOnce({
      ok: true,
      value: { status: "matches", title: "Fictional", files },
    });
    const lookup = await resolveEpisode(device, cinemaSelected, signal);
    if (typeof lookup === "string" || !lookup.files[0]) throw Error("Expected an offer");
    const file = lookup.files[0];
    expect(file.action).toBe(action);
    expect(check).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();

    check.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const progress = vi.fn();
    expect(await deliverEpisode(device, file, signal, progress)).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();

    prepare.mockResolvedValueOnce({ ok: true, value: { ready: true, progress: 100 } });
    deliver.mockResolvedValueOnce({ ok: true, value: media });
    launch.mockResolvedValueOnce({ cut: media.cut, session: "fictional", progress: null });
    await expect(deliverEpisode(device, file, signal, progress)).resolves.toMatchObject({
      url: media.url,
    });
    expect(prepare).toHaveBeenCalledTimes(action === "preparable" ? 1 : 0);
    expect(progress.mock.calls).toEqual(action === "preparable" ? [[100]] : []);
    expect(deliver).toHaveBeenCalledOnce();
    expect(launch).toHaveBeenCalledOnce();
  },
);

it.each([[ready, transfer], [transfer, ready], [{ ...ready, preparable: "yes" }]])(
  "refuses ambiguous hosted transfer consent %#",
  async (...files) => {
    const { device, signal } = await connection();
    find.mockResolvedValueOnce({
      ok: true,
      value: { status: "matches", title: "Fictional", files },
    });
    expect(await resolveEpisode(device, cinemaSelected, signal)).toBe("failed");
    expect(prepare).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
  },
);

it("prepares and issues only the chosen transfer even when its size was unknown", async () => {
  const { device, signal } = await connection();
  const alternative = { ...candidate, hash: "f".repeat(40), bytes: null };
  const selected = bindChoice("fixture", cinemaSelected, alternative);
  const files = [transfer, { candidate: alternative, choice: selected, preparable: true }];
  find.mockResolvedValueOnce({ ok: true, value: { status: "matches", title: "Fictional", files } });
  const lookup = await resolveEpisode(device, cinemaSelected, signal);
  if (typeof lookup === "string" || !lookup.files[1]) throw Error("Expected two transfers");
  check.mockResolvedValueOnce(true);
  prepare.mockResolvedValueOnce({ ok: true, value: { ready: true, progress: 100 } });
  deliver.mockResolvedValueOnce({ ok: true, value: media });
  launch.mockResolvedValueOnce({ cut: media.cut, session: "fictional", progress: null });
  await deliverEpisode(device, lookup.files[1], signal, vi.fn());
  for (const command of [check, prepare, deliver])
    expect(command).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ data: selected }));
  expect(launch).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ data: { choice: selected, bytes: media.bytes } }),
  );
});
