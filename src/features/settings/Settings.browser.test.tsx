import { deferred } from "../../tests/deferred";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { Settings } from "./Settings";
import { emptyPreferences, type Preferences } from "./preferences";
import { listCountries, listServices } from "../streaming/commands";
import "../../ui/tokens.css";

const readMeasurementStatus = vi.hoisted(() =>
  vi.fn<typeof import("./commands").readMeasurementStatus>(),
);
vi.mock("./commands", () => ({ readMeasurementStatus }));
vi.mock("../shortcuts/commands", () => ({ inspectSite: vi.fn() }));
vi.mock("../streaming/commands", () => ({ listCountries: vi.fn(), listServices: vi.fn() }));

const japan = [
  { id: 42, name: "Blue Sky", logo: null },
  { id: 78, name: "Blue Sky Channel", logo: null },
];
const canada = [{ id: 91, name: "Forest", logo: "/issue-cat.webp" }];
const country = page.getByRole("combobox", { name: "Viewing country" });
const save = page.getByRole("button", { name: "Save changes" });
const choose = (name: string) => page.getByRole("checkbox", { name, exact: true });
const onSave = vi.fn<(next: Preferences) => Promise<boolean>>();
const onLocate = vi.fn<() => Promise<string>>();
const cancelLocation = vi.fn();
const onDirty = vi.fn<(dirty: boolean) => void>();
const onSaving = vi.fn<(saving: boolean) => void>();

let cleanup: () => void;
function render(initial = emptyPreferences, latest = initial) {
  function Host({ external, configured = true }: { external?: Preferences; configured?: boolean }) {
    const [preferences, setPreferences] = useState(initial);
    const [device, setDevice] = useState<string | null>(null);
    return (
      <Settings
        preferences={external ?? preferences}
        catalogConfigured={configured}
        onSave={async (next) => {
          const ok = await onSave(next);
          const saved = { ...next, revision: next.revision + 1 };
          setPreferences(ok ? saved : latest);
          return ok ? saved.revision : null;
        }}
        onLocate={async () => {
          const code = await onLocate();
          setDevice(code);
          return code;
        }}
        cancelLocation={cancelLocation}
        deviceCountry={device}
        onDirty={onDirty}
        onSaving={onSaving}
      />
    );
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  root.render(<Host />);
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  return (external: Preferences, configured = true) => {
    root.render(<Host external={external} configured={configured} />);
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listCountries).mockResolvedValue(["JP", "CA", "FR"]);
  vi.mocked(listServices).mockImplementation((code) =>
    Promise.resolve(code === "JP" ? japan : code === "CA" ? canada : []),
  );
  onSave.mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
});

it("requests location only on demand, allows retry, and keeps the detected country off the account", async () => {
  onLocate
    .mockRejectedValueOnce(Error("denied"))
    .mockResolvedValueOnce("JP")
    .mockResolvedValueOnce("CA");
  render();
  await expect.element(country).toHaveValue("");
  expect(onLocate).not.toHaveBeenCalled();
  expect(listServices).not.toHaveBeenCalled();
  const locate = page.getByRole("button", { name: "Use my location" });
  await locate.click();
  await expect.element(page.getByText(/choose a country above/)).toBeVisible();
  await locate.click();
  await expect.element(choose("Blue Sky")).toBeVisible();
  await expect.element(save).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "Refresh location" }).click();
  await choose("Forest").click();
  await save.click();
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ country: null, services: [91], revision: 0 });
});

it("searches by name, saves distinct IDs across markets and clears a manual override", async () => {
  render({ country: "CA", services: [91], revision: 4 });
  await expect.element(choose("Forest")).toBeChecked();
  await country.selectOptions("JP");
  const search = page.getByRole("searchbox", { name: "Search services" });
  await search.fill("CHANNEL");
  await expect.element(choose("Blue Sky")).not.toBeInTheDocument();
  await userEvent.tab();
  await expect.element(choose("Blue Sky Channel")).toHaveFocus();
  await userEvent.keyboard(" ");
  await search.fill("");
  await expect.element(choose("Blue Sky")).not.toBeChecked();
  await expect.element(page.getByText(/unsaved changes/i)).toBeVisible();
  expect(onDirty).toHaveBeenLastCalledWith(true);
  await save.click();
  expect(onSave).toHaveBeenCalledWith({ country: "JP", services: [91, 78], revision: 4 });
  await expect.element(page.getByText(/changes saved/i)).toBeVisible();
  expect(onDirty).toHaveBeenLastCalledWith(false);
  await country.selectOptions("CA");
  await choose("Forest").click();
  await country.selectOptions("JP");
  await choose("Blue Sky Channel").click();
  await country.selectOptions("");
  await save.click();
  expect(onSave).toHaveBeenLastCalledWith({ country: null, services: [], revision: 5 });
  expect(onLocate).not.toHaveBeenCalled();
});

it("keeps edits on failure, blocks duplicate saves and presents the latest version on conflict", async () => {
  const pending = deferred<boolean>();
  onSave.mockRejectedValueOnce(Error("offline")).mockReturnValueOnce(pending.promise);
  render(emptyPreferences, { country: "CA", services: [91], revision: 2 });
  await country.selectOptions("JP");
  await choose("Blue Sky").click();
  await save.click();
  await expect.element(choose("Blue Sky")).toBeChecked();
  await page.getByRole("button", { name: "Retry save" }).click();
  const saving = page.getByRole("button", { name: "Saving…" });
  await expect.element(saving).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(onSave).toHaveBeenCalledTimes(2);
  expect(onSaving).toHaveBeenLastCalledWith(true);
  await expect.element(country).toBeDisabled();
  pending.resolve(false);
  await expect.element(page.getByText(/changed on another device/i)).toBeVisible();
  await expect.element(choose("Forest")).toBeChecked();
  expect(onSaving).toHaveBeenLastCalledWith(false);
  await choose("Forest").click();
  await save.click();
  expect(onSave).toHaveBeenLastCalledWith({ country: "CA", services: [], revision: 2 });
});

it("retries each catalog independently, keeps the saved region and shows empty results", async () => {
  vi.mocked(listCountries).mockRejectedValueOnce(Error("offline"));
  vi.mocked(listServices).mockRejectedValueOnce(Error("offline"));
  render({ country: "JP", services: [42], revision: 1 });
  await expect.element(country).toHaveValue("JP");
  await page.getByRole("button", { name: "Retry countries" }).click();
  await page.getByRole("button", { name: "Retry services" }).click();
  await expect.element(choose("Blue Sky")).toBeChecked();
  await country.selectOptions("FR");
  await expect.element(page.getByText(/No services listed for France/)).toBeVisible();
  await expect.element(country).toHaveValue("FR");
});

it("ignores a late service list after switching countries", async () => {
  const delayed = deferred<typeof japan>();
  vi.mocked(listServices).mockReturnValueOnce(delayed.promise);
  render({ country: "JP", services: [], revision: 1 });
  await expect.element(page.getByText(/Loading services/)).toBeVisible();
  await country.selectOptions("CA");
  await expect.element(choose("Forest")).toBeVisible();
  delayed.resolve(japan);
  await new Promise(requestAnimationFrame);
  await expect.element(choose("Blue Sky")).not.toBeInTheDocument();
  await expect.element(choose("Forest")).toBeVisible();
});

it("distinguishes namesakes and clears even unavailable subscriptions explicitly", async () => {
  vi.mocked(listServices).mockResolvedValueOnce([
    { id: 42, name: "Blue Sky", logo: null },
    { id: 78, name: "Blue Sky", logo: null },
  ]);
  render({ country: "JP", services: [42, 91], revision: 3 });
  await expect.element(choose("Blue Sky · 42")).toBeChecked();
  await expect.element(choose("Blue Sky · 78")).not.toBeChecked();
  const credit = page.getByText("Services by JustWatch via TMDB.", { exact: true });
  await expect.element(credit).toBeVisible();
  await page.getByRole("searchbox").fill("unknown service");
  await expect.element(page.getByText(/No matches/)).toBeVisible();
  await expect.element(credit).toBeVisible();
  await page.getByRole("button", { name: "Clear all" }).click();
  await save.click();
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ country: "JP", services: [], revision: 3 });
});

it("keeps a manual choice when a prior location request finishes late", async () => {
  const location = deferred<string>();
  onLocate.mockReturnValueOnce(location.promise);
  render();
  await page.getByRole("button", { name: "Use my location" }).click();
  await expect.element(page.getByRole("button", { name: "Locating…" })).toBeVisible();
  await country.selectOptions("JP");
  await expect.element(choose("Blue Sky")).toBeVisible();
  location.resolve("CA");
  await new Promise(requestAnimationFrame);
  await expect.element(country).toHaveValue("JP");
  expect(listServices).toHaveBeenCalledExactlyOnceWith("JP");
  await save.click();
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ country: "JP", services: [], revision: 0 });
});

it("keeps keyboard focus on Clear all and cancels a change when the selection is restored", async () => {
  render({ country: "JP", services: [42], revision: 1 });
  await expect.element(choose("Blue Sky")).toBeChecked();
  const clear = page.getByRole("button", { name: "Clear all" });
  await clear.click();
  await expect.element(clear).toHaveFocus();
  await userEvent.tab();
  await expect.element(page.getByRole("searchbox")).toHaveFocus();
  await choose("Blue Sky").click();
  await expect.element(save).toHaveAttribute("aria-disabled", "true");
  expect(onDirty).toHaveBeenLastCalledWith(false);
});

it("accepts a newer account version after the reader undoes their edits", async () => {
  const refresh = render({ country: "JP", services: [42], revision: 1 });
  await choose("Blue Sky").click();
  await choose("Blue Sky").click();
  await expect.element(save).toHaveAttribute("aria-disabled", "true");
  refresh({ country: "CA", services: [91], revision: 2 });
  await expect.element(choose("Forest")).toBeChecked();
  await expect.element(save).toHaveAttribute("aria-disabled", "true");
});

it("keeps the service search hint readable on a phone with doubled text", async () => {
  await page.viewport(360, 800);
  const before = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  try {
    render({ country: "JP", services: [], revision: 1 });
    const search = page.getByRole("searchbox", { name: "Search services" });
    await expect.element(search).toBeVisible();
    await document.fonts.ready;
    const input = search.element();
    if (!(input instanceof HTMLInputElement)) throw Error("Missing search field");
    // Reserve the sheet margins, frame and padding around the form.
    input.style.width = "250px";
    const style = getComputedStyle(input);
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw Error("Missing text metrics");
    context.font = style.font;
    const available =
      input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    expect(input.placeholder).toBeTruthy();
    expect(context.measureText(input.placeholder).width).toBeLessThanOrEqual(available);
  } finally {
    document.documentElement.style.fontSize = before;
  }
});

it("flags a newer device edit that overtakes a successful save response", async () => {
  const pending = deferred<boolean>();
  onSave.mockReturnValueOnce(pending.promise);
  const refresh = render();
  await country.selectOptions("JP");
  await save.click();
  await expect.element(country).toBeDisabled();
  refresh({ country: "CA", services: [91], revision: 2 });
  pending.resolve(true);
  await expect.element(choose("Forest")).toBeChecked();
  await expect.element(page.getByText(/changed on another device/i)).toBeVisible();
  await expect.element(save).toHaveFocus();
});

it("returns keyboard focus to the country choice after retrying its catalog", async () => {
  vi.mocked(listCountries).mockRejectedValueOnce(Error("offline"));
  render();
  const retry = page.getByRole("button", { name: "Retry countries" });
  await expect.element(retry).toBeVisible();
  retry.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("option", { name: "Japan" })).toBeInTheDocument();
  await expect.element(country).toHaveFocus();
});

it("returns keyboard focus to service search when its catalog recovers", async () => {
  vi.mocked(listServices).mockRejectedValueOnce(Error("offline"));
  render({ country: "JP", services: [], revision: 1 });
  const retry = page.getByRole("button", { name: "Retry services" });
  await expect.element(retry).toBeVisible();
  retry.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("searchbox")).toHaveFocus();
});

it("leaves focus where the reader moved during a service retry", async () => {
  const delayed = deferred<typeof japan>();
  vi.mocked(listServices)
    .mockRejectedValueOnce(Error("offline"))
    .mockReturnValueOnce(delayed.promise);
  render({ country: "JP", services: [], revision: 1 });
  await page.getByRole("button", { name: "Retry services" }).click();
  await expect.element(page.getByText(/Loading services/)).toBeVisible();
  country.element().focus();
  delayed.resolve(japan);
  await expect.element(choose("Blue Sky")).toBeVisible();
  await expect.element(country).toHaveFocus();
});

it("keeps Retry available to the keyboard if the service list still fails", async () => {
  vi.mocked(listServices).mockRejectedValue(Error("offline"));
  render({ country: "JP", services: [42], revision: 1 });
  const retry = page.getByRole("button", { name: "Retry services" });
  await retry.click();
  await expect.element(retry).toHaveFocus();
});

const privacy = page.getByRole("button", { name: "Discover privacy" });
const panel = page.getByRole("region", { name: "Discover privacy" });

it("reads measurement only on demand, preserves the draft and ignores a closed panel's reply", async () => {
  const delayed = deferred<{ seasonal: boolean; archive: boolean }>();
  readMeasurementStatus
    .mockReturnValueOnce(delayed.promise)
    .mockResolvedValueOnce({ seasonal: true, archive: false });
  render();
  await country.selectOptions("JP");
  await expect.element(privacy).toHaveAttribute("aria-expanded", "false");
  expect(readMeasurementStatus).not.toHaveBeenCalled();
  privacy.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(panel.getByRole("status")).toHaveTextContent("Checking measurement…");
  await expect.element(privacy).toHaveFocus();
  await userEvent.keyboard(" ");
  await expect.element(panel).not.toBeInTheDocument();
  await userEvent.keyboard("{Enter}");
  await expect.element(panel.getByText("On", { exact: true })).toBeVisible();
  delayed.resolve({ seasonal: false, archive: false });
  await new Promise(requestAnimationFrame);
  await expect.poll(() => panel.element().textContent).toMatch(/Seasonal picks\s*On/);
  await expect.poll(() => panel.element().textContent).toMatch(/From the archives\s*Off/);
  await expect.poll(() => panel.element().textContent).toMatch(/once an hour/i);
  await expect.poll(() => panel.element().textContent).toMatch(/Not interested/);
  await expect.element(country).toHaveValue("JP");
  await expect.element(save).toHaveAttribute("aria-disabled", "false");
  expect(readMeasurementStatus).toHaveBeenCalledTimes(2);
  expect(onSave).not.toHaveBeenCalled();
});

it.each(["reduce", "no-preference"])(
  "recovers Discover privacy with %s motion and doubled text",
  async (motion) => {
    const browser = cdp();
    const before = document.documentElement.style.fontSize;
    await page.viewport(360, 800);
    await browser.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: motion }],
    });
    document.documentElement.style.fontSize = "200%";
    try {
      readMeasurementStatus
        .mockRejectedValueOnce(Error("offline"))
        .mockResolvedValueOnce({ seasonal: true, archive: true });
      render();
      await privacy.click();
      const retry = panel.getByRole("button", { name: "Retry privacy status" });
      await expect.element(retry).toBeVisible();
      await expect
        .element(panel.getByRole("alert"))
        .toHaveTextContent("Couldn’t check measurement.");
      expect(panel.getByText("Off", { exact: true }).elements()).toHaveLength(0);
      await userEvent.tab();
      await expect.element(retry).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => panel.element().textContent).toMatch(/From the archives\s*On/);
      await expect.element(privacy).toHaveFocus();
      await document.fonts.ready;
      expect(privacy.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      expect(panel.element().scrollWidth).toBeLessThanOrEqual(panel.element().clientWidth);
      const icon = privacy.element().querySelector("svg:last-child");
      if (!icon) throw Error("Missing disclosure arrow");
      expect(getComputedStyle(icon).transitionDuration === "0s").toBe(motion === "reduce");
      await userEvent.keyboard(" ");
      await expect.element(privacy).toHaveAttribute("aria-expanded", "false");
      await expect.element(privacy).toHaveFocus();
    } finally {
      document.documentElement.style.fontSize = before;
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);

it("rechecks an expanded disclosure on return and reconnect without disturbing drafts", async () => {
  const delayed = deferred<{ seasonal: boolean; archive: boolean }>();
  readMeasurementStatus
    .mockResolvedValueOnce({ seasonal: false, archive: false })
    .mockReturnValueOnce(delayed.promise)
    .mockResolvedValue({ seasonal: true, archive: true });
  render();
  await country.selectOptions("JP");
  await choose("Blue Sky").click();
  await privacy.click();
  const status = panel.getByRole("status");
  await expect.poll(() => panel.element().textContent).toMatch(/Seasonal picks\s*Off/);
  country.element().focus();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  try {
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
    online.mockReturnValue(false);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise(requestAnimationFrame);
    expect(readMeasurementStatus).toHaveBeenCalledOnce();
    online.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await expect.element(status, { timeout: 600 }).toHaveTextContent("Checking measurement…");
    expect(readMeasurementStatus).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event("online"));
    await expect
      .poll(() => panel.element().textContent, { timeout: 600 })
      .toMatch(/From the archives\s*On/);
    delayed.resolve({ seasonal: true, archive: false });
    await new Promise(requestAnimationFrame);
    await expect.poll(() => panel.element().textContent).toMatch(/From the archives\s*On/);
    await expect.element(country).toHaveFocus();
    await expect.element(country).toHaveValue("JP");
    await expect.element(choose("Blue Sky")).toBeChecked();
    expect(readMeasurementStatus.mock.calls).toEqual([[], [], []]);
    expect(onSave).not.toHaveBeenCalled();
    await privacy.click();
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
    await new Promise(requestAnimationFrame);
    expect(readMeasurementStatus).toHaveBeenCalledTimes(3);
  } finally {
    visibility.mockRestore();
    online.mockRestore();
  }
});

it("keeps focus on privacy retry through automatic recovery", async () => {
  const pending = deferred<{ seasonal: boolean; archive: boolean }>();
  readMeasurementStatus
    .mockRejectedValueOnce(Error("offline"))
    .mockReturnValueOnce(pending.promise);
  render();
  await privacy.click();
  const retry = panel.getByRole("button", { name: "Retry privacy status" });
  await expect.element(retry).toBeVisible();
  const focused = retry.element();
  focused.focus();
  window.dispatchEvent(new Event("online"));
  await expect
    .element(panel.getByRole("status"), { timeout: 600 })
    .toHaveTextContent("Checking measurement…");
  expect(document.activeElement).toBe(focused);
  pending.resolve({ seasonal: true, archive: false });
  await expect.poll(() => panel.element().textContent).toMatch(/Seasonal picks\s*On/);
  expect(document.activeElement).toBe(focused);
  country.element().focus();
  await expect.element(panel.getByRole("button")).not.toBeInTheDocument();
  await expect.element(country).toHaveFocus();
});

it("discards a reply that settles as the expanded disclosure starts refreshing", async () => {
  const first = deferred<{ seasonal: boolean; archive: boolean }>();
  const latest = deferred<{ seasonal: boolean; archive: boolean }>();
  readMeasurementStatus.mockReturnValueOnce(first.promise).mockReturnValueOnce(latest.promise);
  render();
  await privacy.click();
  await expect.element(panel.getByRole("status")).toHaveTextContent("Checking measurement…");
  window.dispatchEvent(new Event("online"));
  first.resolve({ seasonal: false, archive: false });
  await expect.poll(() => readMeasurementStatus.mock.calls.length, { timeout: 600 }).toBe(2);
  await new Promise(requestAnimationFrame);
  await expect
    .element(panel.getByRole("status"), { timeout: 600 })
    .toHaveTextContent("Checking measurement…");
  latest.resolve({ seasonal: true, archive: true });
  await expect.poll(() => panel.element().textContent).toMatch(/From the archives\s*On/);
});

const shortcut = {
  id: "b5f183af-d37c-424e-96c7-fd39e5ebfa84",
  name: "Paper Airship",
  origin: "https://airship.example",
  mode: "title",
} as const;
const editShortcut = page.getByRole("button", { name: "Edit Paper Airship" });

it("protects pending shortcut edits and submits the original revision after a remote change", async () => {
  const initial = { ...emptyPreferences, shortcuts: [shortcut], revision: 3 };
  const latest = { ...initial, country: "FR", revision: 4 };
  const refresh = render(initial, latest);
  await editShortcut.click();
  const name = page.getByRole("textbox", { name: "Service name" });
  await name.fill("Ink");
  expect(onDirty).toHaveBeenLastCalledWith(true);
  refresh(latest);
  await expect.element(name).toHaveValue("Ink");
  await country.selectOptions("JP");
  await expect.element(name).toHaveValue("Ink");
  await expect.element(page.getByText("Finish or cancel the shortcut first.")).toBeVisible();
  await expect.element(save).toHaveAttribute("aria-disabled", "true");
  onSave.mockResolvedValueOnce(false);
  await page.getByRole("button", { name: "Apply shortcut" }).click();
  await save.click();
  expect(onSave).toHaveBeenCalledWith({
    ...initial,
    country: "JP",
    shortcuts: [{ ...shortcut, name: "Ink" }],
  });
  await expect.element(page.getByText(/Settings changed on another device/)).toBeVisible();
  await expect.element(country).toHaveValue("FR");
  await expect.element(editShortcut).toBeVisible();
});

it("ignores a cancelled shortcut and saves an order-only change", async () => {
  const second = {
    ...shortcut,
    id: crypto.randomUUID(),
    name: "Sun",
    origin: "https://sun.example",
  };
  render({ ...emptyPreferences, shortcuts: [shortcut, second] });
  await country.selectOptions("JP");
  await editShortcut.click();
  await country.selectOptions("");
  await expect.element(country).toHaveValue("");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.element(save).toHaveAttribute("aria-disabled", "true");
  expect(onDirty).toHaveBeenLastCalledWith(false);
  await page.getByRole("button", { name: "Move Paper Airship down" }).click();
  expect(save.element()).toHaveAttribute("aria-disabled", "false");
  await save.click();
  expect(onSave).toHaveBeenCalledWith({ ...emptyPreferences, shortcuts: [second, shortcut] });
});

it("keeps unsaved regional choices visible if the catalog token is removed during editing", async () => {
  const refresh = render();
  await country.selectOptions("JP");
  refresh(emptyPreferences, false);
  await page.getByRole("button", { name: "Add service" }).click();
  expect(country.query()).toHaveValue("JP");
  await country.selectOptions("");
  await expect.element(page.getByText(/Set the TMDB read token/)).toBeVisible();
  await expect.element(page.getByRole("textbox", { name: "Website" })).toBeVisible();
});

it("leaves automatic shortcut lookup on for existing services and saves an explicit opt-out", async () => {
  await page.viewport(390, 844);
  const initial = { ...emptyPreferences, shortcuts: [shortcut], revision: 1 };
  const refresh = render(initial);
  const automatic = page.getByRole("switch", { name: "Look up shortcuts automatically" });
  await expect.element(automatic).toBeChecked();
  await expect.element(page.getByText(/Where to watch.*saved sites/)).toBeVisible();
  await automatic.click();
  await expect.element(automatic).not.toBeChecked();
  await expect.element(save).toHaveAttribute("aria-disabled", "false");
  await userEvent.keyboard("{Space}");
  await expect.element(automatic).toBeChecked();
  await expect.element(save).toHaveAttribute("aria-disabled", "true");
  expect(onSave).not.toHaveBeenCalled();
  await automatic.click();
  await save.click();
  expect(onSave).toHaveBeenCalledWith({ ...initial, autoLookup: false });
  await expect.element(page.getByText("Changes saved.")).toBeVisible();
  const latest = { ...initial, autoLookup: false, revision: 2 };
  refresh(latest, false);
  await expect.element(automatic).not.toBeChecked();
  await automatic.click();
  await save.click();
  expect(onSave).toHaveBeenLastCalledWith({ ...latest, autoLookup: true });
});

it("keeps the automatic lookup state legible at double text size", async () => {
  await page.viewport(390, 844);
  const before = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  try {
    render({ ...emptyPreferences, shortcuts: [shortcut], autoLookup: false });
    const automatic = page.getByRole("switch", { name: "Look up shortcuts automatically" });
    const state = automatic.getByText("Off", { exact: true });
    await expect.element(state).toBeVisible();
    await document.fonts.ready;
    const text = document.createRange();
    text.selectNodeContents(state.element());
    expect(text.getClientRects()).toHaveLength(1);
  } finally {
    document.documentElement.style.fontSize = before;
  }
});
