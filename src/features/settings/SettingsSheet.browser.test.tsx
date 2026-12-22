import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import { SettingsSheet } from "./SettingsSheet";
import { readPreferences, savePreferences } from "./commands";
import { emptyPreferences } from "./preferences";
import { useViewingPreferences } from "./use-viewing-preferences";
import "../../ui/tokens.css";

const back = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ history: { back, block: () => vi.fn() } }),
}));
vi.mock("../updates/commands", () => ({
  readServerVersion: () => Promise.resolve(appVersion),
}));
vi.mock("../research/feedback-commands", () => ({}));
vi.mock("../research/contribution", () => ({}));
vi.mock("./commands", () => ({ readPreferences: vi.fn(), savePreferences: vi.fn() }));
vi.mock("../shortcuts/commands", () => ({ inspectSite: vi.fn() }));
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
    expect(sheet.getByRole("button", { name: "Prepare feedback" }).element()).toBeVisible();
    expect(sheet.getByRole("button", { name: "Preview research summary" }).element()).toBeVisible();
    expect(sheet.getByRole("link", { name: "Compare releases" }).element()).toBeVisible();
    const targets = sheet.element().querySelectorAll<HTMLElement>("*");
    expect([...targets].filter((el) => el.tabIndex >= 0 && el.checkVisibility())).toHaveLength(8);
    await userEvent.tab();
    const add = sheet.getByRole("button", { name: "Add service" });
    await expect.element(add).toHaveFocus();
    await add.click();
    await sheet.getByRole("textbox", { name: "Website" }).fill("https://novel.example");
    await sheet.getByRole("button", { name: "Back" }).click();
    await expect.element(page.getByRole("dialog", { name: "Discard your changes?" })).toBeVisible();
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
    await expect.element(button("Add service")).toBeVisible();
    await expect.element(button("Back")).toHaveFocus();
    await userEvent.tab();
    expect(button("Add service").element()).toHaveFocus();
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
