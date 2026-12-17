import { expect, it, onTestFinished, vi } from "vitest";
import { page } from "vitest/browser";
import { RealDebridError } from "../../integrations/real-debrid/transport";
import { cinemaSelected } from "../../tests/cinema-fixture";
import "../../ui/tokens.css";
import { defaultPlaybackPreferences } from "../settings/playback-preferences";
import { mount } from "../show/components/catalog-fixture";
import { SourceSheet } from "./SourceSheet";
import { rememberTracks } from "./track-evidence";
import { useSource } from "./use-source";

const { lookup, deliver } = vi.hoisted(() => ({ lookup: vi.fn(), deliver: vi.fn() }));
vi.mock("./resolve", () => ({ resolveEpisode: lookup, deliverEpisode: deliver }));

function render() {
  const signal = new AbortController().signal;
  const device = {
    client: {
      signal,
      disconnect: vi.fn(),
      find: vi.fn(),
      issue: vi.fn(),
      prepareAndIssue: vi.fn(),
    },
    preferences: defaultPlaybackPreferences,
    tracks: rememberTracks(signal),
    headers: { "x-cinema-tab": "fictional" },
    positions: [],
  };
  const listings = vi.fn();
  function Screen() {
    const { source, restriction, open, play, close, cancel } = useSource(device, vi.fn());
    return (
      <>
        <button
          type="button"
          disabled={!!restriction}
          onClick={(event) => {
            void open(cinemaSelected, event.currentTarget);
          }}
        >
          Find episode
        </button>
        {source && (
          <SourceSheet
            {...source}
            preferences={device.preferences}
            onCancel={cancel}
            onClose={close}
            onRetry={vi.fn()}
            onPlay={(index) => {
              void play(index);
            }}
            onListings={() => {
              listings();
              close();
            }}
          />
        )}
      </>
    );
  }
  const unmount = mount(<Screen />);
  onTestFinished(() => {
    unmount();
    vi.resetAllMocks();
  });
  return listings;
}

const button = (name: string) => page.getByRole("button", { name, exact: true });

it.each([
  ["file-refused", /refused this file/i],
  ["transfer-limit", /transfer limit/i],
  ["network-refused", /refused.*network/i],
  ["transfer-invalid", /invalid.*transfer|transfer.*invalid/i],
  ["traffic-exhausted", /traffic limit.*Remote Traffic allowance/i],
  ["file-unavailable", /file.*unavailable/i],
  ["reconcile", /may already exist.*Don’t retry/i],
] as const)("explains %s and locks playback without replaying a write", async (code, message) => {
  const action = code === "reconcile" ? "ready" : "preparable";
  lookup.mockResolvedValueOnce({
    title: "Sky Courier",
    files: [{ action, candidate: { hash: "b".repeat(40), bytes: 123, fileIndex: 0 } }],
  });
  const error = new RealDebridError(code);
  error.message = "private provider details";
  deliver.mockRejectedValueOnce(error);
  const listings = render();
  await button("Find episode").click();
  await page.getByRole("checkbox").click();
  await button(action === "ready" ? "Play" : "Prepare & play").click();
  const dialog = page.getByRole("dialog");
  const text = dialog.getByRole("status").element().textContent;
  expect(text).toMatch(message);
  expect(text).toMatch(/check your Real-Debrid account.*before reconnecting/i);
  expect(text).toMatch(/playback is locked.*Settings/i);
  expect(dialog.element().textContent).not.toContain(error.message);
  expect(dialog.getByRole("button").all()).toHaveLength(2);
  await expect.element(button("Close")).toHaveFocus();
  await button("Where to watch").click();
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(button("Find episode")).toBeDisabled();
  expect(listings).toHaveBeenCalledOnce();
  expect(lookup).toHaveBeenCalledOnce();
  expect(deliver).toHaveBeenCalledOnce();
});
