import { RealDebridError } from "../../integrations/real-debrid/transport";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import { CinemaContext, type CinemaAccess } from "../cinema/context";
import { SettingsSheet } from "./SettingsSheet";
import { readPreferences, savePreferences } from "./commands";
import { emptyPreferences } from "./preferences";
import { useViewingPreferences } from "./use-viewing-preferences";
import "../../ui/tokens.css";

const back = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ history: { back, block: () => vi.fn() } }),
}));
vi.mock("./commands", () => ({ readPreferences: vi.fn(), savePreferences: vi.fn() }));
vi.mock("../streaming/commands", () => ({
  listCountries: () => Promise.resolve(["JP", "CA"]),
  listServices: () => Promise.resolve([]),
}));

const appVersion = "edition-" + "0123456789abcdef".repeat(4);
const sheet = page.getByRole("dialog", { name: "Settings" });
const version = sheet.getByText("Loaded version " + appVersion, { exact: true });

function Editor() {
  const account = useViewingPreferences(true);
  return <SettingsSheet account={account} standalone={false} appVersion={appVersion} />;
}

it("keeps the loaded version readable through opening, failure and retry with doubled text", async () => {
  await page.viewport(360, 800);
  const before = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  const opening = deferred<undefined>();
  vi.mocked(readPreferences)
    .mockImplementationOnce(async () => {
      await opening.promise;
      throw Error("offline");
    })
    .mockResolvedValue({ ...emptyPreferences, catalog: "tmdb-missing" });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    root.render(<Editor />);
    await expect.element(sheet.getByText("Opening settings…")).toBeVisible();
    expect(version.element()).toBeVisible();
    await expect.element(sheet.getByRole("button", { name: "Back" })).toHaveFocus();

    opening.resolve(undefined);
    await expect.element(sheet.getByRole("alert")).toHaveTextContent("Couldn’t load settings.");
    expect(version.element()).toBeVisible();
    await userEvent.tab();
    await expect.element(sheet.getByRole("button", { name: "Retry" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(sheet.getByText(/Set the TMDB read token/)).toBeVisible();
    expect(version.element()).toBeVisible();
    expect(sheet.getByText("Playback").elements()).toHaveLength(0);
    await expect.element(sheet.getByRole("button", { name: "Discover privacy" })).toHaveFocus();

    await userEvent.tab();
    await expect
      .element(sheet.getByRole("button", { name: "Recommendation research" }))
      .toHaveFocus();
    await document.fonts.ready;
    const label = version.element();
    const text = document.createRange();
    text.selectNodeContents(label);
    expect(text.getClientRects().length).toBeGreaterThan(1);
    expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
    expect(label.scrollHeight).toBeLessThanOrEqual(label.clientHeight);
    expect(sheet.element().scrollWidth).toBeLessThanOrEqual(sheet.element().clientWidth);
    const targets = sheet.element().querySelectorAll<HTMLElement>("*");
    expect([...targets].filter((el) => el.tabIndex >= 0 && el.checkVisibility())).toHaveLength(3);
  } finally {
    root.unmount();
    host.remove();
    document.documentElement.style.fontSize = before;
  }
});

it("guards a draft and a failed save but accepts Back as soon as the retry succeeds", async () => {
  const pending = deferred<Awaited<ReturnType<typeof savePreferences>>>();
  vi.mocked(readPreferences).mockResolvedValue({ ...emptyPreferences, catalog: "tmdb-configured" });
  vi.mocked(savePreferences)
    .mockRejectedValueOnce(Error("offline"))
    .mockReturnValueOnce(pending.promise);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  root.render(<Editor />);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const discard = page.getByRole("dialog", { name: "Discard your changes?" });
  const country = page.getByRole("combobox", { name: "Viewing country" });
  try {
    await country.selectOptions("JP");
    await expect.element(page.getByText("Unsaved changes")).toBeVisible();
    expect(version.element()).toBeVisible();
    await button("Save changes").click();
    await expect.element(button("Retry save")).toBeVisible();
    expect(version.element()).toBeVisible();
    await button("Back").click();
    await expect.element(discard).toBeVisible();
    await button("Keep editing").click();
    await button("Retry save").click();
    await expect.element(button("Back")).toBeDisabled();
    expect(version.element()).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(back).not.toHaveBeenCalled();
    await expect.element(discard).not.toBeInTheDocument();

    // Activate Back on the first saved render, before a later turn can clear stale draft state.
    const leave = button("Back").element();
    if (!(leave instanceof HTMLButtonElement)) throw Error("Missing Back button");
    const observer = new MutationObserver(() => {
      if (!host.textContent.includes("Changes saved.")) return;
      observer.disconnect();
      leave.click();
    });
    observer.observe(host, { childList: true, characterData: true, subtree: true });
    pending.resolve({
      saved: true,
      preferences: { ...emptyPreferences, country: "JP", revision: 1 },
    });
    await expect.element(page.getByText("Changes saved.")).toBeVisible();
    expect(back).toHaveBeenCalledOnce();
    await expect.element(discard).not.toBeInTheDocument();

    await country.selectOptions("CA");
    await button("Back").click();
    await expect.element(discard).toBeVisible();
    expect(back).toHaveBeenCalledOnce();
  } finally {
    root.unmount();
    host.remove();
  }
});

function playbackEditor(catalog: "tmdb-missing" | "tmdb-configured" = "tmdb-missing") {
  vi.mocked(readPreferences).mockResolvedValue({ ...emptyPreferences, catalog });
  back.mockClear();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    root.unmount();
    host.remove();
  });
  const cinema = {
    status: "connected",
    preferences: { audio: "ja", subtitles: "en" },
    episode: () => null,
    open: vi.fn(),
    connect: vi.fn<CinemaAccess["connect"]>(),
    disconnect: vi.fn<CinemaAccess["disconnect"]>(),
    save: vi.fn<CinemaAccess["save"]>(),
    override: vi.fn(),
  } satisfies CinemaAccess;
  function render(changes: Partial<CinemaAccess> = {}) {
    root.render(
      <CinemaContext value={{ ...cinema, ...changes }}>
        <Editor />
      </CinemaContext>,
    );
  }
  return { ...cinema, render };
}

const control = (name: string) => page.getByRole("button", { name, exact: true });
const audio = sheet.getByRole("combobox", { name: "Audio" });
const subtitles = sheet.getByRole("combobox", { name: "Subtitles" });

it("requires an explicit connection and clears the masked token even when setup fails", async () => {
  const { render, connect } = playbackEditor();
  const token = "fictional-key";
  connect.mockRejectedValueOnce(Error(token));
  render({ status: "setup" });
  const input = sheet.getByLabelText("Real-Debrid API token");
  await expect.element(input).toHaveAttribute("type", "password");
  expect(input.element()).not.toHaveAttribute("name");
  expect(input.element()).toHaveAttribute("autocomplete", "off");
  expect(audio.elements()).toHaveLength(0);
  await input.fill(token);
  expect(connect).not.toHaveBeenCalled();
  await userEvent.tab();
  await expect.element(control("Connect Real-Debrid")).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(sheet.getByText(/Couldn’t connect/)).toBeVisible();
  expect(connect).toHaveBeenCalledWith(token);
  expect(sheet.element().textContent).not.toContain(token);
  expect(input.element()).toHaveValue("");
  await control("Back").click();
  expect(back).toHaveBeenCalledOnce();
});

function deviceStorage(saved: boolean) {
  return {
    hasSaved: vi.fn<() => Promise<boolean>>().mockResolvedValue(saved),
    connectSaved: vi.fn<() => Promise<void>>(),
    forget: vi.fn<() => Promise<void>>(),
  };
}

const remember = sheet.getByRole("checkbox", { name: "Remember this device" });
const credential = sheet.getByLabelText("Real-Debrid API token");
const reconnect = control("Reconnect Real-Debrid");
const forgetDevice = control("Forget this device");

it("explains how to replace a rejected saved token without deleting it", async () => {
  const { render } = playbackEditor();
  const storage = deviceStorage(true);
  storage.connectSaved.mockRejectedValueOnce(new RealDebridError("authorization"));
  render({ status: "setup", ...storage });
  await reconnect.click();
  await expect
    .element(sheet.getByRole("alert"))
    .toHaveTextContent(
      "Couldn’t connect. Check your subscription. To replace the saved token, choose Forget this device.",
    );
  expect(storage.forget).not.toHaveBeenCalled();
  expect(credential.elements()).toHaveLength(0);
});

it.each([
  ["unavailable", "This browser couldn’t complete the Real-Debrid account check. Try again later."],
  ["timeout", "Real-Debrid took too long to respond. Try again later."],
  ["rate-limit", "Real-Debrid received too many requests. Wait before trying again."],
  ["authorization", "Couldn’t connect. Check your Real-Debrid token and subscription."],
] as const)(
  "explains %s without exposing the token or assuming a storage failure",
  async (code, message) => {
    const { render, connect } = playbackEditor();
    connect.mockRejectedValueOnce(new RealDebridError(code));
    render({ status: "setup", ...deviceStorage(false) });
    await credential.fill("fictional-key");
    await remember.click();
    await control("Connect Real-Debrid").click();
    await expect.element(sheet.getByRole("alert")).toBeVisible();
    expect(sheet.getByRole("alert").element().textContent).toBe(message);
    expect(credential.element()).toHaveValue("");
    expect(remember.element()).not.toBeChecked();
  },
);

it("requires keyboard opt-in to remember this device and clears the token after failure", async () => {
  const { render, connect } = playbackEditor();
  const storage = deviceStorage(false);
  connect.mockRejectedValue(Error("fictional-key"));
  render({ status: "setup", ...storage });
  await expect.element(remember, { timeout: 1500 }).toBeVisible();
  expect(remember.element()).not.toBeChecked();
  expect(remember.element()).toHaveAccessibleDescription(/trusted private device/i);
  await credential.fill("tab-key");
  await control("Connect Real-Debrid").click();
  expect(connect).toHaveBeenCalledWith("tab-key");
  await credential.fill("fictional-key");
  await userEvent.tab();
  expect(remember.element()).toHaveFocus();
  await userEvent.keyboard(" ");
  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  await expect.element(sheet.getByText(/Couldn’t connect/)).toBeVisible();
  expect(connect).toHaveBeenLastCalledWith("fictional-key", true);
  expect(remember.element()).not.toBeChecked();
  await expect.element(sheet.getByText(/without saving/)).toBeVisible();
  expect(credential.element()).toHaveValue("");
  expect(sheet.element().textContent).not.toContain("fictional-key");
  expect(storage.hasSaved).toHaveBeenCalledOnce();
  expect(storage.connectSaved).not.toHaveBeenCalled();
});

it("checks this device once after disconnect and forgets a rejected credential only on request", async () => {
  const { render, disconnect, connect } = playbackEditor();
  const storage = deviceStorage(true);
  const check = deferred<boolean>();
  storage.hasSaved.mockReturnValueOnce(check.promise);
  storage.connectSaved.mockRejectedValue(Error("corrupt-key"));
  storage.forget.mockRejectedValueOnce(Error("corrupt-key")).mockResolvedValueOnce(undefined);
  disconnect.mockImplementationOnce(() => {
    render({ status: "setup", ...storage });
    return Promise.resolve();
  });
  render(storage);
  await expect.element(control("Disconnect")).toBeVisible();
  expect(storage.hasSaved).not.toHaveBeenCalled();
  await control("Disconnect").click();
  await expect.poll(() => storage.hasSaved.mock.calls.length, { timeout: 1500 }).toBe(1);
  expect(credential.elements()).toHaveLength(0);
  check.resolve(true);
  await expect.element(reconnect).toBeVisible();
  expect(credential.elements()).toHaveLength(0);
  expect(remember.elements()).toHaveLength(0);
  expect(storage.connectSaved).not.toHaveBeenCalled();
  await reconnect.click();
  await expect.element(sheet.getByText(/Couldn’t connect/)).toBeVisible();
  expect(storage.connectSaved).toHaveBeenCalledOnce();
  expect(storage.forget).not.toHaveBeenCalled();
  await forgetDevice.click();
  await expect.element(sheet.getByText(/Couldn’t forget/)).toBeVisible();
  expect(sheet.element().textContent).not.toContain("corrupt-key");
  await forgetDevice.click();
  await expect.element(credential).toHaveFocus();
  expect(credential.element()).toHaveValue("");
  expect(remember.element()).not.toBeChecked();
  expect(storage.hasSaved).toHaveBeenCalledOnce();
  expect(connect).not.toHaveBeenCalled();
});

it("cancels a pending reconnect without forgetting this device or surfacing late errors", async () => {
  const { render, disconnect } = playbackEditor();
  const storage = deviceStorage(true);
  const pending = deferred<undefined>();
  storage.connectSaved.mockImplementationOnce(async () => {
    await pending.promise;
    throw Error("canceled");
  });
  render({ status: "setup", ...storage });
  await expect.element(reconnect, { timeout: 1500 }).toBeVisible();
  await reconnect.click();
  await expect.element(control("Back")).toBeDisabled();
  expect(forgetDevice.element()).toHaveAttribute("aria-disabled", "true");
  await control("Cancel connection").click();
  expect(disconnect).toHaveBeenCalledOnce();
  pending.resolve(undefined);
  await expect.element(control("Back")).toBeEnabled();
  expect(reconnect.element()).toBeVisible();
  expect(sheet.getByRole("alert").elements()).toHaveLength(0);
  expect(storage.forget).not.toHaveBeenCalled();
});

it("keeps tab-only setup available when this device blocks storage", async () => {
  const { render, connect } = playbackEditor();
  const storage = deviceStorage(false);
  storage.hasSaved.mockRejectedValue(Error("private-error"));
  render({ status: "setup", ...storage });
  await expect.element(sheet.getByText(/storage is unavailable/i), { timeout: 1500 }).toBeVisible();
  expect(remember.elements()).toHaveLength(0);
  expect(sheet.element().textContent).not.toContain("private-error");
  await credential.fill("tab-key");
  await control("Connect Real-Debrid").click();
  expect(connect).toHaveBeenCalledWith("tab-key");
  expect(storage.connectSaved).not.toHaveBeenCalled();
});

it("protects failed playback edits, reports stale writes and disconnects without a catalog", async () => {
  const { render, save, disconnect, override } = playbackEditor();
  save.mockRejectedValueOnce(Error("offline")).mockImplementationOnce(() => {
    render({ preferences: { audio: "en", subtitles: "ja" } });
    return Promise.resolve(false);
  });
  disconnect.mockImplementationOnce(() => {
    render({ status: "setup" });
    return Promise.resolve();
  });
  render();
  await expect.element(sheet.getByText(/Set the TMDB read token/)).toBeVisible();
  expect(audio.element()).toHaveValue("ja");
  expect(subtitles.element()).toHaveValue("en");
  await audio.selectOptions("original");
  await subtitles.selectOptions("off");
  await control("Save playback").click();
  expect(save).toHaveBeenCalledWith({ audio: "original", subtitles: "off" });
  expect(override).not.toHaveBeenCalled();
  await expect.element(sheet.getByText(/Couldn’t save playback/)).toBeVisible();
  expect(subtitles.element()).toHaveValue("off");
  await control("Back").click();
  await control("Keep editing").click();
  await control("Save playback").click();
  await expect.element(sheet.getByText(/Playback changed on another device/)).toBeVisible();
  expect(audio.element()).toHaveValue("en");
  expect(subtitles.element()).toHaveValue("ja");
  await control("Disconnect").click();
  await expect.element(control("Connect Real-Debrid")).toBeVisible();
  expect(audio.elements()).toHaveLength(0);
  expect(version.element()).toBeVisible();
  expect(control("Recommendation research").element()).toBeVisible();
  await control("Back").click();
  expect(back).toHaveBeenCalledOnce();
});

it("protects viewing drafts through a playback save and connection expiry", async () => {
  const { render, save } = playbackEditor("tmdb-configured");
  const pending = deferred<boolean>();
  save.mockReturnValue(pending.promise);
  render();
  const country = sheet.getByRole("combobox", { name: "Viewing country" });
  await country.selectOptions("CA");
  await subtitles.selectOptions("he");
  await control("Save playback").click();
  await expect.element(control("Back")).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  expect(back).not.toHaveBeenCalled();
  render({ preferences: { audio: "ja", subtitles: "he" } });
  pending.resolve(true);
  await expect.element(sheet.getByText("Playback saved.")).toBeVisible();
  expect(subtitles.element()).toHaveValue("he");
  expect(country.element()).toHaveValue("CA");
  await audio.selectOptions("en");
  render({ status: "setup" });
  await expect.element(control("Connect Real-Debrid")).toBeVisible();
  expect(country.element()).toHaveValue("CA");
  await control("Back").click();
  await control("Keep editing").click();
  await country.selectOptions("");
  await control("Back").click();
  expect(back).toHaveBeenCalledOnce();
});

it("cancels a pending connection and ignores the late rejection", async () => {
  const { render, connect, disconnect } = playbackEditor();
  const pending = deferred<undefined>();
  connect.mockImplementationOnce(async () => {
    await pending.promise;
    throw Error("canceled");
  });
  disconnect.mockResolvedValueOnce(undefined);
  render({ status: "setup" });
  const input = sheet.getByLabelText("Real-Debrid API token");
  await input.fill("fictional-key");
  await control("Connect Real-Debrid").click();
  expect(input.element()).toHaveValue("");
  await expect.element(control("Back")).toBeDisabled();
  await control("Cancel connection").click();
  expect(disconnect).toHaveBeenCalledOnce();
  pending.resolve(undefined);
  await expect.element(control("Back")).toBeEnabled();
  expect(sheet.getByRole("alert").elements()).toHaveLength(0);
  expect(input.element()).toHaveValue("");
});

it("keeps keyboard focus inside playback through connection and disconnect", async () => {
  const { render, connect, disconnect } = playbackEditor("tmdb-configured");
  connect.mockImplementationOnce(() => {
    render();
    return Promise.resolve();
  });
  disconnect.mockImplementationOnce(() => {
    render({ status: "setup" });
    return Promise.resolve();
  });
  render({ status: "setup" });
  await control("Connect Real-Debrid").click();
  expect(connect).not.toHaveBeenCalled();
  const input = sheet.getByLabelText("Real-Debrid API token");
  await input.fill("fictional-key");
  await control("Connect Real-Debrid").click();
  await expect.element(audio).toBeVisible();
  const heading = sheet.getByRole("heading", { name: "Playback" });
  await expect.element(heading).toHaveFocus();
  await userEvent.tab();
  expect(audio.element()).toHaveFocus();
  await control("Disconnect").click();
  await expect.element(heading).toHaveFocus();
  await userEvent.tab();
  expect(input.element()).toHaveFocus();
});

it("tests the player on demand and confirms erasure separately from a draft", async () => {
  const { render, save } = playbackEditor();
  const sample = vi.fn();
  const erase = vi
    .fn<NonNullable<CinemaAccess["erase"]>>()
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(undefined);
  render({ sample, erase });
  await expect.element(audio).toBeVisible();
  expect(sheet.element().scrollWidth).toBeLessThanOrEqual(sheet.element().clientWidth);
  await control("Test player").click();
  expect(sample).toHaveBeenCalledWith(control("Test player").element());
  await subtitles.selectOptions("off");
  await control("Erase saved positions").click();
  await expect.element(control("Keep positions")).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(control("Erase saved positions")).toHaveFocus();
  await control("Erase saved positions").click();
  await control("Keep positions").click();
  expect(erase).not.toHaveBeenCalled();
  await control("Erase saved positions").click();
  await control("Erase positions").click();
  await expect.element(sheet.getByText(/Couldn’t erase/)).toBeVisible();
  await control("Erase saved positions").click();
  await control("Erase positions").click();
  await expect.element(sheet.getByText("Saved positions erased.")).toBeVisible();
  expect(erase).toHaveBeenCalledTimes(2);
  expect(save).not.toHaveBeenCalled();
  expect(subtitles.element()).toHaveValue("off");
  await control("Back").click();
  await expect.element(control("Keep editing")).toBeVisible();
});

it("withholds the credential field on an insecure origin", async () => {
  vi.stubGlobal("isSecureContext", false);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const { render, connect } = playbackEditor();
  const storage = deviceStorage(true);
  render({ status: "setup", ...storage });
  await expect.element(sheet.getByText(/Open Celbound over HTTPS/)).toBeVisible();
  expect(storage.hasSaved).not.toHaveBeenCalled();
  expect(sheet.getByLabelText("Real-Debrid API token").elements()).toHaveLength(0);
  expect(control("Connect Real-Debrid").elements()).toHaveLength(0);
  expect(connect).not.toHaveBeenCalled();
});

it("keeps enlarged language choices readable and retains edits after a failed disconnect", async () => {
  await page.viewport(360, 800);
  const before = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  onTestFinished(() => {
    document.documentElement.style.fontSize = before;
  });
  const { render, disconnect, save } = playbackEditor();
  disconnect.mockRejectedValueOnce(Error("offline"));
  render();
  await audio.selectOptions("original");
  await subtitles.selectOptions("off");
  await document.fonts.ready;
  expect(sheet.element().scrollWidth).toBeLessThanOrEqual(sheet.element().clientWidth);
  await control("Discard playback edits and disconnect").click();
  await expect.element(sheet.getByText(/Couldn’t disconnect/)).toBeVisible();
  expect(save).not.toHaveBeenCalled();
  expect(audio.element()).toHaveValue("original");
  expect(subtitles.element()).toHaveValue("off");
  await audio.selectOptions("ja");
  await subtitles.selectOptions("en");
  await control("Back").click();
  expect(back).toHaveBeenCalledOnce();
});
