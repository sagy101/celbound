import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { page, cdp } from "vitest/browser";
import { Shell } from "../../ui/shell";
import "../../ui/tokens.css";
import { checkForUpdates, readServerVersion } from "./commands";
import { releasesUrl, type UpdateResult } from "./releases";
import { UpdateBookmark, UpdateProvider, UpdateSettings } from "./UpdateSettings";

vi.mock("./commands", () => ({ checkForUpdates: vi.fn(), readServerVersion: vi.fn() }));

const current = "v1.0.0-rc.9";
const tag = "v1.0.0-rc.10";
function available(version = tag): UpdateResult {
  return {
    current,
    status: "available",
    release: {
      tag: version,
      url: releasesUrl + "/tag/" + version,
      notes: "Faster searches. <img src=x> [extra](https://invalid.example)",
    },
  };
}

const button = (name: string) => page.getByRole("button", { name, exact: true });
const check = button("Check now");
const bookmark = page.getByRole("img", { name: "Update available" });
const daily = page.getByRole("checkbox", { name: /daily/ });
const channel = page.getByRole("combobox", { name: "Release channel" });

const host = document.createElement("div");
function mount(version = current, server = version) {
  document.body.append(host);
  const root = createRoot(host);
  vi.mocked(readServerVersion).mockResolvedValue(server);
  function render(editing = false, open = true, active = true) {
    root.render(
      <UpdateProvider appVersion={version} active={active}>
        <Shell
          date="2026-12-13"
          path="/calendar"
          openSettings={() => undefined}
          settingsBadge={<UpdateBookmark />}
        >
          {open && <UpdateSettings appVersion={version} editing={editing} />}
        </Shell>
      </UpdateProvider>,
    );
  }
  render();
  return {
    render,
    close: () => {
      root.unmount();
    },
  };
}
afterEach(() => {
  host.remove();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("celbound:updates:")) localStorage.removeItem(key);
  }
});

it("checks manually by default, reviews a release as plain text and keeps its bookmark outside Settings", async () => {
  vi.mocked(checkForUpdates).mockResolvedValue(available());
  const view = mount();
  try {
    await expect.element(channel).toHaveValue("rc");
    expect(daily.element()).not.toBeChecked();
    await new Promise<void>((done) =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          done();
        }),
      ),
    );
    expect(checkForUpdates).not.toHaveBeenCalled();
    expect(readServerVersion).not.toHaveBeenCalled();
    expect(host.textContent).toMatch(/GitHub.*IP/);
    await check.click();
    expect(checkForUpdates).toHaveBeenCalledWith({ data: { mode: "manual", channel: "rc" } });
    await expect.element(bookmark).toBeVisible();
    expect(host.textContent).toContain(current);
    expect(host.textContent).toContain(tag);
    expect(host.textContent).toContain("<img src=x>");
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toMatch(/migration/);
    expect(page.getByRole("link", { name: /Review/ }).element()).toHaveAttribute(
      "href",
      releasesUrl + "/tag/" + tag,
    );
    view.render(false, false);
    await expect.element(check).not.toBeInTheDocument();
    expect(bookmark.element()).toBeVisible();
  } finally {
    view.close();
  }
});

it("keeps opt-in checks active outside Settings, skips just one release and stops on opt-out", async () => {
  vi.mocked(checkForUpdates).mockResolvedValue(available());
  let view = mount();
  try {
    await daily.click();
    await expect.element(bookmark).toBeVisible();
    expect(checkForUpdates).toHaveBeenCalledWith({ data: { mode: "daily", channel: "rc" } });
    await button("Skip this release").click();
    await expect.element(bookmark).not.toBeInTheDocument();
    view.close();
    view = mount();
    await expect.element(page.getByText(/Skipped/)).toBeVisible();
    expect(bookmark.query()).toBeNull();
    view.close();
    vi.mocked(checkForUpdates).mockResolvedValue(available("v1.0.0-rc.11"));
    view = mount();
    view.render(false, false, false);
    await expect.element(check).not.toBeInTheDocument();
    expect(checkForUpdates).toHaveBeenCalledTimes(2);
    view.render(false, false, true);
    await expect.element(bookmark).toBeVisible();
    view.render();
    await daily.click();
    view.close();
    view = mount();
    await expect.element(daily).not.toBeChecked();
    expect(checkForUpdates).toHaveBeenCalledTimes(3);
  } finally {
    view.close();
  }
});

it("defers a release until tomorrow and keeps a way to review it", async () => {
  vi.mocked(checkForUpdates).mockResolvedValue(available());
  const view = mount();
  try {
    await check.click();
    await button("Remind me tomorrow").click();
    await expect.element(bookmark).not.toBeInTheDocument();
    await button("Show release").click();
    await expect.element(bookmark).toBeVisible();
  } finally {
    view.close();
  }
});

it("offers a manual comparison for a custom build", async () => {
  const view = mount("dev");
  try {
    await expect
      .element(page.getByRole("link", { name: "Compare releases" }))
      .toHaveAttribute("href", releasesUrl);
    expect(check.query()).toBeNull();
    await new Promise<void>((done) =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          done();
        }),
      ),
    );
    expect(checkForUpdates).not.toHaveBeenCalled();
    expect(readServerVersion).not.toHaveBeenCalled();
  } finally {
    view.close();
  }
});

it("distinguishes an old tab from an old server and protects unsaved edits", async () => {
  vi.mocked(checkForUpdates).mockResolvedValue({ current: tag, status: "current", release: null });
  const view = mount();
  try {
    view.render(true);
    await check.click();
    await expect.element(button("Reload")).toBeDisabled();
    expect(host.textContent).toContain(tag);
    expect(check.query()).toBeNull();
    view.render(false);
    await expect.element(button("Reload")).toBeEnabled();
    expect(readServerVersion).not.toHaveBeenCalled();
  } finally {
    view.close();
  }
});

it("checks local health only when an update command fails after a server upgrade", async () => {
  vi.mocked(checkForUpdates).mockRejectedValueOnce(Error("missing command"));
  const view = mount(current, tag);
  try {
    await expect.element(check).toBeVisible();
    expect(readServerVersion).not.toHaveBeenCalled();
    await check.click();
    await expect.element(button("Reload")).toBeEnabled();
    expect(readServerVersion).toHaveBeenCalledOnce();
  } finally {
    view.close();
  }
});

it("offers another manual check after a network failure and honors a stable channel choice", async () => {
  vi.mocked(checkForUpdates)
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue({ current, status: "current", release: null });
  const view = mount();
  try {
    await channel.selectOptions("stable");
    await check.click();
    await expect.element(page.getByText(/Couldn’t check/)).toBeVisible();
    await check.click();
    await expect.element(page.getByText(/up to date/)).toBeVisible();
    expect(checkForUpdates).toHaveBeenLastCalledWith({
      data: { mode: "manual", channel: "stable" },
    });
  } finally {
    view.close();
  }
});

it("shows the deferred tag again after one day without opting into automatic checks", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.mocked(checkForUpdates).mockResolvedValue(available());
  let view = mount();
  try {
    await check.click();
    await button("Remind me tomorrow").click();
    await expect.element(page.getByText(/Deferred/)).toBeVisible();
    view.close();
    vi.setSystemTime(Date.now() + 86_400_000);
    view = mount();
    await check.click();
    await expect.element(bookmark).toBeVisible();
    expect(checkForUpdates).toHaveBeenCalledTimes(2);
  } finally {
    view.close();
    vi.useRealTimers();
  }
});

it("leaves daily checks off and preserves manual checks when browser storage is blocked", async () => {
  vi.mocked(checkForUpdates).mockResolvedValue({
    current: "v1.0.0",
    status: "unavailable",
    release: null,
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  const view = mount("v1.0.0");
  try {
    await expect.element(channel).toHaveValue("stable");
    await daily.click();
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("Couldn’t save this choice. Check your browser storage.");
    expect(daily.element()).not.toBeChecked();
    expect(checkForUpdates).not.toHaveBeenCalled();
    await check.click();
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Couldn’t check for updates. Try again in a minute.");
  } finally {
    view.close();
  }
});

it("describes a new release on the Settings gear without obstructing Search", async () => {
  await page.viewport(320, 640);
  vi.mocked(checkForUpdates).mockResolvedValue(available());
  const view = mount();
  try {
    await check.click();
    view.render(false, false);
    await expect.element(bookmark).toBeVisible();
    await document.fonts.ready;
    const gear = button("Settings");
    const mark = bookmark.element().getBoundingClientRect();
    const search = page.getByRole("link", { name: "Search" }).element().getBoundingClientRect();
    expect(mark.right).toBeLessThan(search.left);
    expect(mark.top).toBeGreaterThanOrEqual(0);
    expect(gear.element().getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    const { frameTree } = await cdp().send("Page.getFrameTree");
    const frame = frameTree.childFrames?.find((child) => child.frame.url === window.location.href);
    if (!frame) throw Error("Missing Vitest browser frame");
    const { nodes } = await cdp().send("Accessibility.getFullAXTree", { frameId: frame.frame.id });
    const settings = nodes.find(
      (node) => node.name?.value === "Settings" && node.role?.value === "button",
    );
    expect(settings).toBeDefined();
    expect(settings?.description?.value).toBe("Update available");
  } finally {
    view.close();
  }
});
