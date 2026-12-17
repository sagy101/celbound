import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { RealDebridError } from "../../integrations/real-debrid/transport";
import { deferred } from "../../tests/deferred";
import type { CinemaAccess } from "../cinema/context";
import { PlaybackSettings } from "./PlaybackSettings";
import "../../ui/tokens.css";
import "./settings.css";

function editor() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    root.unmount();
    host.remove();
  });
  const cinema = {
    remote: true,
    preferences: { audio: "ja", subtitles: "en" },
    sample: vi.fn(),
    open: vi.fn(),
    episode: () => null,
    override: vi.fn(),
    save: vi.fn<CinemaAccess["save"]>(),
    connect: vi.fn<CinemaAccess["connect"]>(),
    disconnect: vi.fn<CinemaAccess["disconnect"]>(),
    hasSaved: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    connectSaved: vi.fn<() => Promise<void>>(),
    forget: vi.fn<() => Promise<void>>(),
  };
  const saving = vi.fn();
  function render(status: CinemaAccess["status"] = "setup") {
    root.render(
      <PlaybackSettings cinema={{ ...cinema, status }} onDirty={vi.fn()} onSaving={saving} />,
    );
  }
  return { ...cinema, render, saving, host };
}

const button = (name: string) => page.getByRole("button", { name, exact: true });
const connect = button("Connect Real-Debrid");
const sample = button("Test player");
const heading = page.getByRole("heading", { name: "Playback" });

it("offers the local sample before explicit server connection without checking this device", async () => {
  const account = editor();
  account.render();
  await expect.element(sample).toBeVisible();
  expect(account.hasSaved).not.toHaveBeenCalled();
  expect(account.host.querySelector("input")).toBeNull();
  expect(account.host.textContent).toMatch(/private server/i);
  expect(account.host.textContent).toMatch(/directly from Real-Debrid/i);
  expect(account.host.textContent).toMatch(/Play.*Remote Traffic/);
  expect(account.host.textContent).not.toMatch(/token|remember|forget|reconnect/i);
  expect(account.host.textContent).toMatch(/Prepare & play.*transfer/i);
  await sample.click();
  expect(account.sample).toHaveBeenCalledExactlyOnceWith(sample.element());
  expect(account.connect).not.toHaveBeenCalled();
  await userEvent.tab();
  expect(connect.element()).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(account.connect).toHaveBeenCalledExactlyOnceWith("");
  expect(account.hasSaved).not.toHaveBeenCalled();
  expect(account.connectSaved).not.toHaveBeenCalled();
  expect(account.open).not.toHaveBeenCalled();
});

it("cancels a server check and ignores late failures", async () => {
  const account = editor();
  const pending = deferred<undefined>();
  account.connect.mockImplementationOnce(async () => {
    await pending.promise;
    throw Error("late failure");
  });
  account.render();
  await expect.element(connect, { timeout: 1500 }).toBeVisible();
  await connect.click();
  expect(sample.element()).toHaveAttribute("aria-disabled", "true");
  expect(account.saving).toHaveBeenLastCalledWith(true);
  await button("Cancel connection").click();
  pending.resolve(undefined);
  await expect.element(connect).toBeEnabled();
  expect(account.saving).toHaveBeenLastCalledWith(false);
  expect(account.disconnect).toHaveBeenCalledOnce();
  expect(account.forget).not.toHaveBeenCalled();
  expect(page.getByRole("alert").elements()).toHaveLength(0);
});

it("keeps server check errors private and directs account problems to the operator", async () => {
  const account = editor();
  account.connect
    .mockRejectedValueOnce(Error("private detail"))
    .mockRejectedValueOnce(new RealDebridError("authorization"))
    .mockRejectedValueOnce(new RealDebridError("rate-limit"));
  account.render();
  await expect.element(connect, { timeout: 1500 }).toBeVisible();
  for (let attempt = 0; attempt < 2; attempt++) {
    await connect.click();
    await expect.element(page.getByRole("alert")).toBeVisible();
    expect(page.getByRole("alert").element().textContent).toMatch(/server operator/i);
    expect(account.host.textContent).not.toMatch(/private detail|token|remember|forget/i);
  }
  await connect.click();
  await expect.element(page.getByText(/Wait before trying again/)).toBeVisible();
});

it("disconnects only the tab while keeping the server account and settings intact", async () => {
  const account = editor();
  account.disconnect.mockImplementationOnce(() => {
    account.render();
    return Promise.resolve();
  });
  account.render("connected");
  await expect.element(button("Disconnect")).toBeVisible();
  expect(account.host.textContent).toMatch(/this tab/i);
  expect(account.host.textContent).toMatch(/server/i);
  expect(account.host.textContent).not.toMatch(/token|revoke|forget/i);
  expect(sample.elements()).toHaveLength(1);
  await button("Disconnect").click();
  await expect.element(heading).toHaveFocus();
  await expect.element(connect).toBeVisible();
  expect(account.hasSaved).not.toHaveBeenCalled();
  expect(account.save).not.toHaveBeenCalled();
  expect(account.forget).not.toHaveBeenCalled();
});
