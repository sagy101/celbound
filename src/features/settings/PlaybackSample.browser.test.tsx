import { expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import "../../ui/tokens.css";
import Cinema from "../cinema/Cinema";
import { useCinema, type CinemaAccess } from "../cinema/context";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { PlaybackSettings } from "./PlaybackSettings";

const account = vi.hoisted(() => ({
  connect: vi.fn<CinemaAccess["connect"]>(),
  connectSaved: vi.fn<NonNullable<CinemaAccess["connectSaved"]>>(),
  save: vi.fn<CinemaAccess["save"]>(),
  disconnect: vi.fn<CinemaAccess["disconnect"]>(),
  preferences: { audio: "ja", subtitles: "en" },
}));
const attach = vi.hoisted(() => vi.fn());
vi.mock("../cinema/connection", () => ({ useConnection: () => account }));
vi.mock("../cinema/use-saves", () => ({ useSaves: () => ({ forSession: attach }) }));
vi.mock("../cinema/use-source", () => ({ useSource: () => ({}) }));
vi.mock("../cinema/ServiceAlternatives", () => ({ ServiceAlternatives: () => null }));

function Settings() {
  const cinema = useCinema();
  return (
    cinema && (
      <PlaybackSettings cinema={cinema} onDirty={() => undefined} onSaving={() => undefined} />
    )
  );
}

function render(enabled = true) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  function setEnabled(enabled: boolean) {
    flushSync(() => {
      root.render(
        <Cinema enabled={enabled}>
          <Settings />
        </Cinema>,
      );
    });
  }
  setEnabled(enabled);
  onTestFinished(() => {
    root.unmount();
    host.remove();
    vi.clearAllMocks();
  });
  return setEnabled;
}

const testPlayer = page.getByRole("button", { name: "Test player", exact: true });
const player = page.getByRole("dialog", { name: "Playback test" });
const token = page.getByLabelText("Real-Debrid API token");

it("offers the local player before connection and returns focus without opening an episode", async () => {
  render();
  await expect.element(token).toBeVisible();
  expect(document.querySelector("video")).toBeNull();
  expect(page.getByRole("button", { name: "Play", exact: true }).elements()).toHaveLength(0);
  await expect.element(testPlayer, { timeout: 1500 }).toBeVisible();
  await testPlayer.click();
  await expect.element(player, { timeout: 1500 }).toBeVisible();
  await expect.element(player.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  expect(player.element().querySelector("video")?.paused).toBe(true);
  await userEvent.keyboard("{Escape}");
  await expect.element(testPlayer).toHaveFocus();
  expect(document.querySelector("video")).toBeNull();
  expect(token.element()).toHaveValue("");
  expect(account.connect).not.toHaveBeenCalled();
  expect(account.connectSaved).not.toHaveBeenCalled();
  expect(account.save).not.toHaveBeenCalled();
  expect(attach).not.toHaveBeenCalled();
});

it("blocks the local sample during a connection and restores it on cancel", async () => {
  const pending = deferred<undefined>();
  account.connect.mockReturnValueOnce(pending.promise);
  render();
  await token.fill("fictional-token");
  await page.getByRole("button", { name: "Connect Real-Debrid", exact: true }).click();
  await expect.element(testPlayer, { timeout: 1500 }).toHaveAttribute("aria-disabled", "true");
  testPlayer.element().focus();
  await userEvent.keyboard("{Enter}");
  expect(player.elements()).toHaveLength(0);
  await page.getByRole("button", { name: "Cancel connection" }).click();
  pending.resolve(undefined);
  await expect.element(testPlayer).toBeEnabled();
  expect(account.disconnect).toHaveBeenCalledOnce();
});

it("closes the sample when Cinema is disabled and never opens it again implicitly", async () => {
  const setEnabled = render();
  await testPlayer.click();
  await expect.element(player).toBeVisible();
  setEnabled(false);
  expect(testPlayer.elements()).toHaveLength(0);
  expect(token.elements()).toHaveLength(0);
  expect(document.querySelector("video")).toBeNull();
  setEnabled(true);
  await expect.element(testPlayer, { timeout: 1500 }).toBeVisible();
  expect(document.querySelector("video")).toBeNull();
});
