import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import { listCountries, listServices } from "../streaming/commands";
import { readPreferences, savePreferences } from "./commands";
import { locateCountry } from "./location";
import type { Preferences } from "./preferences";
import { Settings } from "./Settings";
import { useViewingPreferences } from "./use-viewing-preferences";
import "../../ui/tokens.css";

vi.mock("./commands", () => ({ readPreferences: vi.fn(), savePreferences: vi.fn() }));
vi.mock("../streaming/commands", () => ({ listCountries: vi.fn(), listServices: vi.fn() }));
vi.mock(import("./location"), async (original) => ({
  ...(await original()),
  locateCountry: vi.fn(),
}));

function Editor() {
  const account = useViewingPreferences(true);
  if (account.status !== "ready") return null;
  return (
    <>
      <output aria-label="Saved country">{account.preferences.country ?? "Automatic"}</output>
      <Settings {...account} onSave={account.save} onLocate={account.locate} />
    </>
  );
}

it("rejects a delayed detection after a manual country overtakes an unsaved service edit", async () => {
  const automatic: Preferences = { country: null, services: [42], revision: 1 };
  const manual = { ...automatic, country: "US", revision: 2 };
  const approved = deferred<Awaited<ReturnType<typeof readPreferences>>>();
  vi.mocked(readPreferences)
    .mockResolvedValueOnce({ ...automatic, catalog: "tmdb-configured" })
    .mockReturnValueOnce(approved.promise)
    .mockResolvedValue({ ...manual, catalog: "tmdb-configured" });
  vi.mocked(savePreferences).mockResolvedValue({ saved: false, preferences: manual });
  vi.mocked(locateCountry).mockResolvedValue("JP");
  vi.mocked(listCountries).mockResolvedValue(["JP", "US"]);
  vi.mocked(listServices).mockResolvedValue([{ id: 42, name: "Forest", logo: null }]);

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    root.render(<Editor />);
    const country = page.getByRole("combobox", { name: "Viewing country" });
    const detect = page.getByRole("button", { name: "Use my location" });
    await page.getByRole("button", { name: "Clear all" }).click();
    await expect.element(page.getByText("Unsaved changes")).toBeVisible();
    await expect.element(detect).toHaveAttribute("aria-disabled", "false");
    await detect.click();
    await expect.poll(() => vi.mocked(readPreferences).mock.calls.length).toBe(2);

    // A reconnect sees the other device's override before the earlier reply arrives.
    // The unsaved draft keeps the location control mounted.
    window.dispatchEvent(new Event("online"));
    await expect.element(page.getByLabelText("Saved country")).toHaveTextContent("US");
    await expect.element(country).toHaveValue("");
    approved.resolve({ ...automatic, catalog: "tmdb-configured" });
    await expect.element(page.getByRole("button", { name: "Locating…" })).not.toBeInTheDocument();
    await expect.element(page.getByText("Unsaved changes")).toBeVisible();
    expect.soft(listServices).not.toHaveBeenCalledWith("JP");
    expect(savePreferences).not.toHaveBeenCalled();

    await page.getByRole("button", { name: "Save changes" }).click();
    await expect.element(page.getByText(/changed on another device/)).toBeVisible();
    expect(savePreferences).toHaveBeenCalledExactlyOnceWith({ ...automatic, services: [] });
    await expect.element(country).toHaveValue("US");
    await expect.element(page.getByRole("checkbox", { name: "Forest" })).toBeChecked();
    await country.selectOptions("");
    await expect.element(detect, { timeout: 1500 }).toBeVisible();
  } finally {
    root.unmount();
    host.remove();
  }
});
