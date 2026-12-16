import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import { SettingsSheet } from "./SettingsSheet";
import { readPreferences, savePreferences } from "./commands";
import { emptyPreferences } from "./preferences";
import { useViewingPreferences } from "./use-viewing-preferences";

const back = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ history: { back, block: () => vi.fn() } }),
}));
vi.mock("./commands", () => ({ readPreferences: vi.fn(), savePreferences: vi.fn() }));
vi.mock("../streaming/commands", () => ({
  listCountries: () => Promise.resolve(["JP", "CA"]),
  listServices: () => Promise.resolve([]),
}));

function Editor() {
  const account = useViewingPreferences(true);
  return <SettingsSheet account={account} standalone={false} />;
}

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
    await button("Save changes").click();
    await expect.element(button("Retry save")).toBeVisible();
    await button("Back").click();
    await expect.element(discard).toBeVisible();
    await button("Keep editing").click();
    await button("Retry save").click();
    await expect.element(button("Back")).toBeDisabled();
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
