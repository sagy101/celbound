import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import { createEditionCache } from "../discover/edition-cache";
import type { ResearchStatus } from "../research/model";
import { ShortcutReviewContext } from "./shortcut-review";
import { RecommendationPrivacy } from "./RecommendationPrivacy";
import "./settings.css";
import "./sheet.css";
import "../../ui/tokens.css";

const { read, save, diagnostics } = vi.hoisted(() => ({
  diagnostics: vi.fn<typeof import("./commands").readMeasurementStatus>(),
  read: vi.fn<typeof import("./commands").readResearchStatus>(),
  save: vi.fn<typeof import("./commands").saveResearchChange>(),
}));
vi.mock("./commands", () => ({
  readResearchStatus: read,
  saveResearchChange: save,
  readMeasurementStatus: diagnostics,
}));

const off: ResearchStatus = {
  active: false,
  revision: 0,
  archive: false,
  interactions: false,
  providers: false,
  days: 90,
  since: null,
  expiresAt: null,
  lastAt: null,
  count: 0,
  editions: 0,
  viewsUnder14: 0,
  viewsUnder30: 0,
  gaps: 0,
};
const since = Date.UTC(2026, 8, 1, 12, 0);
const active: ResearchStatus = {
  ...off,
  active: true,
  revision: 1,
  archive: true,
  days: 180,
  since,
  expiresAt: since + 180 * 86400000,
};
const button = (name: string) => page.getByRole("button", { name, exact: true });
const open = button("Recommendation research");
const region = page.getByRole("region", { name: "Recommendation research" });
const control = page.getByRole("switch", { name: "Collect signals" });
const archive = page.getByRole("checkbox", { name: "Include archive picks" });
const interactions = page.getByRole("checkbox", { name: "Include navigation and media" });
const providers = page.getByRole("checkbox", { name: "Include provider details" });
const shortcutDiagnostics = page.getByRole("checkbox", { name: "Include shortcut diagnostics" });
const shortcutSwitch = page.getByRole("switch", { name: "Shortcut diagnostics" });
const status = region.getByRole("status");
let cleanup: () => void;
let reviewShortcuts: () => void;
beforeEach(() => {
  vi.resetAllMocks();
  diagnostics.mockResolvedValue({ seasonal: true, archive: true });
  read.mockResolvedValue(off);
  const host = document.createElement("div");
  host.className = "viewing-settings settings-page";
  host.style.background = "var(--paper)";
  document.body.append(host);
  const root = createRoot(host);
  root.render(<RecommendationPrivacy />);
  reviewShortcuts = () => {
    root.render(
      <ShortcutReviewContext.Provider value>
        <RecommendationPrivacy />
      </ShortcutReviewContext.Provider>,
    );
  };
  cleanup = () => {
    root.unmount();
    host.remove();
  };
});
afterEach(() => {
  cleanup();
});

it("requires an explicit start for this library even when diagnostics are enabled", async () => {
  const pending = deferred<ResearchStatus>();
  save.mockReturnValueOnce(pending.promise);
  await button("Discover privacy").click();
  await expect.element(page.getByText("Seasonal picks")).toBeVisible();
  expect(read).not.toHaveBeenCalled();
  await open.click();
  await expect.element(status).toHaveTextContent("Off");
  expect(control.element()).toHaveAttribute("aria-checked", "false");
  expect(archive.element()).not.toBeChecked();
  expect(interactions.element()).not.toBeChecked();
  expect(page.getByRole("radio", { name: "90 days" }).element()).toBeChecked();
  await archive.click();
  await page.getByRole("radio", { name: "180 days" }).click();
  await control.click();
  await expect.poll(() => page.getByRole("dialog").element().textContent).toMatch(/180 days.+UTC/);
  await userEvent.keyboard("{Escape}");
  await expect.element(control).toHaveFocus();
  expect(save).not.toHaveBeenCalled();
  await userEvent.keyboard(" ");
  await button("Start collecting").click();
  expect(save.mock.calls).toEqual([
    [
      {
        action: "start",
        revision: 0,
        archive: true,
        interactions: false,
        providers: false,
        shortcutDiagnostics: false,
        days: 180,
      },
    ],
  ]);
  expect(control.element()).toHaveAttribute("aria-checked", "false");
  pending.resolve(active);
  await expect.element(status).toHaveTextContent("Waiting for first event");
  expect(control.element()).toHaveAttribute("aria-checked", "true");
  expect(region.element().textContent).toContain("2026-09-01 12:00 UTC");
});

it("stops across devices and requires a second, cancellable decision to delete", async () => {
  const recorded = { ...active, count: 19, editions: 4, gaps: 1, lastAt: since + 60000 };
  const paused = { ...recorded, active: false, since: null, archive: false, revision: 2 };
  read.mockResolvedValue(recorded);
  save.mockResolvedValueOnce(paused).mockResolvedValueOnce({ ...off, revision: 3 });
  await open.click();
  await expect.element(status).toHaveTextContent("Incomplete");
  expect(region.element().textContent).toMatch(/Saved events\s*19/);
  expect(region.element().textContent).toMatch(/Seasonal editions\s*4/);
  expect(region.element().textContent).toMatch(/Gaps\s*1/);
  expect(region.element().textContent).toContain("2026-09-01 12:01 UTC");
  await control.click();
  await button("Stop collecting").click();
  await expect.element(status).toHaveTextContent("Paused");
  expect(archive.element()).not.toBeChecked();
  await button("Delete research data").click();
  await expect.poll(() => page.getByRole("dialog").element().textContent).toMatch(/backups/i);
  await button("Cancel").click();
  await expect.element(button("Delete research data")).toHaveFocus();
  expect(save.mock.calls).toEqual([[{ action: "stop", revision: 1 }]]);
  await button("Delete research data").click();
  await button("Confirm deletion").click();
  await expect.element(status).toHaveTextContent("Off");
  expect(save.mock.calls[1]).toEqual([{ action: "delete", revision: 2 }]);
  expect(region.element().textContent).toMatch(/Saved events\s*0/);
});

it("withholds stale controls and reads again after a lost response", async () => {
  read
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(off)
    .mockResolvedValue({ ...active, count: 2, lastAt: since });
  save.mockRejectedValue(Error("Research settings changed. Reload and try again."));
  await open.click();
  await expect.element(region.getByRole("alert")).toBeVisible();
  expect(control.elements()).toHaveLength(0);
  await button("Refresh research status").click();
  await control.click();
  await button("Start collecting").click();
  await expect
    .element(region.getByRole("alert"))
    .toHaveTextContent("Couldn’t confirm the change. Refresh research status and try again.");
  expect(control.elements()).toHaveLength(0);
  await button("Refresh research status").click();
  await expect.element(status).toHaveTextContent("Collecting");
  expect(control.element()).toHaveAttribute("aria-checked", "true");
  expect(save).toHaveBeenCalledOnce();
});

it("distinguishes previous evidence and expiry from the live collection", async () => {
  read.mockResolvedValue({
    ...active,
    count: 2,
    editions: 1,
    lastAt: since - 1000,
    expiresAt: since + 86400000,
  });
  await open.click();
  await expect.element(status).toHaveTextContent("Waiting for first event");
  expect(region.element().textContent).toContain("2026-09-02 12:00 UTC");
  expect(region.element().textContent).not.toContain("2026-09-29 12:00 UTC");
  expect(region.element().textContent).toContain("2027-02-28 12:00 UTC");
  expect(region.element().textContent).toContain("Archive picks on");
  expect(region.element().textContent).toContain("Navigation and media off");
  expect(shortcutSwitch.element()).toHaveAttribute("aria-checked", "false");
  await control.click();
  await button("Cancel").click();
  await expect.element(control).toHaveFocus();
  expect(save).not.toHaveBeenCalled();
});

it("confirms media alone and deletes while collecting with doubled text and reduced motion", async () => {
  const browser = cdp();
  const before = document.documentElement.style.fontSize;
  await page.viewport(360, 800);
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  document.documentElement.style.fontSize = "200%";
  save
    .mockResolvedValueOnce({
      ...active,
      archive: false,
      interactions: true,
      days: 90,
      expiresAt: since + 90 * 86400000,
    })
    .mockResolvedValueOnce({ ...off, revision: 2 });
  try {
    await open.click();
    await interactions.click();
    await document.fonts.ready;
    expect(region.element().scrollWidth).toBeLessThanOrEqual(region.element().clientWidth);
    await control.click();
    const dialog = page.getByRole("dialog");
    await expect.element(button("Cancel")).toHaveFocus();
    expect(dialog.element().textContent).toContain("navigation and media");
    expect(dialog.element().textContent).not.toContain("archive picks");
    expect(dialog.element().textContent).not.toContain("weights, traits and dates");
    expect(dialog.element().scrollWidth).toBeLessThanOrEqual(dialog.element().clientWidth);
    await userEvent.tab();
    await expect.element(button("Start collecting")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(status).toHaveTextContent("Waiting for first event");
    expect(save.mock.calls[0]).toEqual([
      {
        action: "start",
        revision: 0,
        archive: false,
        interactions: true,
        providers: false,
        shortcutDiagnostics: false,
        days: 90,
      },
    ]);
    expect(region.element().scrollWidth).toBeLessThanOrEqual(region.element().clientWidth);
    const state = shortcutSwitch.getByText("Off", { exact: true });
    const text = document.createRange();
    text.selectNodeContents(state.element());
    expect(text.getClientRects()).toHaveLength(1);
    await button("Delete research data").click();
    await button("Confirm deletion").click();
    await expect.element(status).toHaveTextContent("Off");
    await expect.element(control).toHaveFocus();
    expect(save.mock.calls[1]).toEqual([{ action: "delete", revision: 1 }]);
  } finally {
    document.documentElement.style.fontSize = before;
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it("keeps the pending decision stable across reconnect and rechecks the next time", async () => {
  const pending = deferred<ResearchStatus>();
  save.mockReturnValueOnce(pending.promise);
  await open.click();
  await control.click();
  window.dispatchEvent(new Event("online"));
  await button("Start collecting").click();
  window.dispatchEvent(new Event("online"));
  await expect.element(control).toHaveFocus();
  await userEvent.keyboard(" ");
  expect(page.getByRole("dialog").elements()).toHaveLength(0);
  expect(save).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledOnce();
  pending.resolve({ ...active, archive: false, days: 90, expiresAt: since + 90 * 86400000 });
  await expect.element(status).toHaveTextContent("Waiting for first event");
  window.dispatchEvent(new Event("online"));
  await expect.element(status).toHaveTextContent("Off");
  expect(read).toHaveBeenCalledTimes(2);
});

it("records shortcut diagnostics only by separate consent for this period", async () => {
  const optedIn = {
    ...active,
    archive: false,
    shortcutDiagnostics: true,
    days: 90,
    expiresAt: since + 90 * 86400000,
  } satisfies ResearchStatus;
  save
    .mockResolvedValueOnce(optedIn)
    .mockResolvedValueOnce({ ...off, revision: 2, expiresAt: optedIn.expiresAt });
  await open.click();
  await expect.element(shortcutDiagnostics).not.toBeChecked();
  await expect
    .element(shortcutDiagnostics)
    .toHaveAccessibleDescription(/series ID.*episode.*link type.*site names, addresses or clicks/);
  await shortcutDiagnostics.click();
  await control.click();
  const dialog = page.getByRole("dialog");
  await expect
    .element(dialog)
    .toHaveAccessibleDescription(
      /shortcut diagnostics.*fallback.*site names, addresses or clicks/i,
    );
  expect(save).not.toHaveBeenCalled();
  await button("Start collecting").click();
  await expect.element(shortcutSwitch).toHaveAttribute("aria-checked", "true");
  expect(save.mock.calls[0]).toEqual([
    {
      action: "start",
      revision: 0,
      archive: false,
      interactions: false,
      providers: false,
      shortcutDiagnostics: true,
      days: 90,
    },
  ]);
  await control.click();
  await button("Stop collecting").click();
  await expect.element(shortcutDiagnostics).not.toBeChecked();
});

it("opens review without enrolling and remembers a confirmed decline", async () => {
  read.mockResolvedValue({ ...active, shortcutReviewPending: true });
  save.mockResolvedValue({ ...active, revision: 2, shortcutReviewPending: false });
  reviewShortcuts();
  await expect.element(shortcutSwitch, { timeout: 1500 }).toHaveFocus();
  expect(shortcutSwitch.element()).toHaveAttribute("aria-checked", "false");
  await userEvent.keyboard(" ");
  await expect.element(button("Cancel")).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(shortcutSwitch).toHaveFocus();
  expect(save).not.toHaveBeenCalled();
  await shortcutSwitch.click();
  await button("Keep off").click();
  await expect.element(shortcutSwitch).toHaveFocus();
  expect(save.mock.calls).toEqual([
    [{ action: "shortcuts", revision: 1, shortcutDiagnostics: false }],
  ]);
  expect(control.element()).toHaveAttribute("aria-checked", "true");
  await shortcutSwitch.click();
  expect(button("Keep off").elements()).toHaveLength(0);
  await button("Cancel").click();
});

it("lets current readers change shortcut diagnostics without restarting research", async () => {
  read.mockResolvedValue({ ...active, shortcutReviewPending: true });
  save
    .mockResolvedValueOnce({ ...active, revision: 2, shortcutDiagnostics: true })
    .mockResolvedValueOnce({ ...active, revision: 3, shortcutDiagnostics: false });
  await open.click();
  await expect.element(shortcutSwitch, { timeout: 1500 }).toBeVisible();
  await shortcutSwitch.click();
  await expect
    .element(page.getByRole("dialog"))
    .toHaveAccessibleDescription(/series ID.*episode.*link type.*site names, addresses or clicks/);
  await button("Turn on").click();
  await expect.element(shortcutSwitch).toHaveAttribute("aria-checked", "true");
  await shortcutSwitch.click();
  await expect.element(page.getByRole("dialog")).toHaveAccessibleDescription(/expiry/);
  await button("Turn off").click();
  await expect.element(shortcutSwitch).toHaveAttribute("aria-checked", "false");
  expect(control.element()).toHaveAttribute("aria-checked", "true");
  expect(save.mock.calls).toEqual([
    [{ action: "shortcuts", revision: 1, shortcutDiagnostics: true }],
    [{ action: "shortcuts", revision: 2, shortcutDiagnostics: false }],
  ]);
});

it("asks separately to keep provider details and resets the choice on stop", async () => {
  const optedIn = {
    ...active,
    archive: false,
    providers: true,
    days: 90,
    expiresAt: since + 90 * 86400000,
  } satisfies ResearchStatus;
  save
    .mockResolvedValueOnce(optedIn)
    .mockResolvedValueOnce({ ...off, revision: 2, expiresAt: optedIn.expiresAt });
  await open.click();
  await expect.element(providers).not.toBeChecked();
  await providers.click();
  await control.click();
  const notice = page.getByRole("dialog").element().textContent;
  expect(notice).not.toMatch(/shortcut diagnostics/i);
  expect(notice).toContain("weights, traits and dates");
  expect(notice).toContain("before you opted in");
  expect(notice).toContain("after deletion");
  expect(notice).toContain("as new activity");
  expect(notice).toContain("original titles, synopses, scores and vote counts");
  expect(notice).toContain("no extra requests");
  expect(notice).toContain("art styles, studio and writing credits");
  expect(notice).toContain("category and page");
  await button("Start collecting").click();
  await expect.element(status).toHaveTextContent("Waiting for first event");
  expect(save.mock.calls[0]).toEqual([
    {
      action: "start",
      revision: 0,
      archive: false,
      interactions: false,
      providers: true,
      shortcutDiagnostics: false,
      days: 90,
    },
  ]);
  expect(region.element().textContent).toContain("Provider details on");
  await control.click();
  await button("Stop collecting").click();
  await expect.element(providers).not.toBeChecked();
});

it("forgets cached Discover picks only after a confirmed change without reloading them", async () => {
  const cache = createEditionCache<string>();
  const load = vi.fn(() => Promise.resolve("old picks"));
  const pending = deferred<ResearchStatus>();
  save
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ ...off, revision: 2, expiresAt: active.expiresAt })
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce({ ...off, revision: 3 });
  await cache.get("library", load);
  await open.click();
  await control.click();
  await button("Start collecting").click();
  expect(cache.peek("library")).toBe("old picks");
  pending.resolve({ ...active, archive: false, days: 90, expiresAt: since + 90 * 86400000 });
  await expect.element(status).toHaveTextContent("Waiting for first event");
  expect(cache.peek("library")).toBeNull();
  await cache.get("library", load);
  await control.click();
  await button("Stop collecting").click();
  await expect.element(status).toHaveTextContent("Paused");
  expect(cache.peek("library")).toBeNull();
  await cache.get("library", load);
  await button("Delete research data").click();
  await button("Confirm deletion").click();
  await expect.element(region.getByRole("alert")).toBeVisible();
  expect(cache.peek("library")).toBe("old picks");
  read.mockResolvedValueOnce({ ...off, revision: 2, expiresAt: active.expiresAt });
  await button("Refresh research status").click();
  await button("Delete research data").click();
  await button("Confirm deletion").click();
  await expect.element(status).toHaveTextContent("Off");
  expect(cache.peek("library")).toBeNull();
  expect(load).toHaveBeenCalledTimes(3);
});

it("explains the initial library snapshot and optional signals before starting", async () => {
  await open.click();
  await expect.element(status).toHaveTextContent("Off");
  const text = region.element().textContent;
  expect(text).toContain("IDs of all shows already in this library");
  expect(text).toContain("search selections and their rank");
  expect(text).toContain("streaming service matches and link types");
  expect(text).toContain("Archive details require both provider details and archive picks");
  expect(text).toContain("Archive interactions also need archive picks");
  expect(text).toContain("up to 90 UTC days");
  expect(text).toContain("weights, traits and dates");
  expect(text).toContain("before you opted in");
  expect(text).toContain("after deletion");
  expect(text).toContain("as new activity");
  expect(save).not.toHaveBeenCalled();
});

it("distinguishes a restart from extending the earlier collection", async () => {
  read.mockResolvedValue({
    ...off,
    revision: 2,
    count: 3,
    expiresAt: since + 86400000,
    lastAt: since - 1000,
  });
  save.mockResolvedValue({
    ...active,
    revision: 3,
    archive: false,
    count: 3,
    lastAt: since - 1000,
    expiresAt: since + 86400000,
  });
  await open.click();
  await expect.element(status).toHaveTextContent("Paused");
  expect(region.element().textContent).toContain(
    "Restarting leaves earlier expiry dates unchanged",
  );
  expect(region.element().textContent).toContain("2026-09-02 12:00 UTC");
  expect(region.element().textContent).not.toContain("2026-09-29 12:00 UTC");
  expect(archive.element()).not.toBeChecked();
  expect(interactions.element()).not.toBeChecked();
  expect(providers.element()).not.toBeChecked();
  await page.getByRole("radio", { name: "180 days" }).click();
  await control.click();
  await button("Start collecting").click();
  await expect.element(status).toHaveTextContent("Waiting for first event");
  expect(region.element().textContent).toContain("2026-09-02 12:00 UTC");
  expect(region.element().textContent).not.toContain("2026-09-29 12:00 UTC");
  expect(region.element().textContent).toContain("2027-02-28 12:00 UTC");
});

it.each(["confirmed", "lost reply"])(
  "waits for a pending change then rereads the server on reopen (%s)",
  async (mode) => {
    const commit = deferred<undefined>();
    let server = off;
    read.mockImplementation(() => Promise.resolve(server));
    diagnostics.mockImplementation(() =>
      Promise.resolve({ seasonal: server.active, archive: server.archive }),
    );
    save.mockImplementation(async () => {
      await commit.promise;
      server = {
        ...active,
        days: 90,
        archive: false,
        count: 1,
        lastAt: since + 1000,
        expiresAt: since + 90 * 86400000,
      };
      if (mode === "lost reply") throw Error("response lost");
      return { ...server, count: 0, lastAt: null };
    });
    await open.click();
    await control.click();
    await button("Start collecting").click();
    await expect.element(status).toHaveTextContent("Saving research settings…");
    await button("Discover privacy").click();
    await open.click();
    const staleControl = control.elements().length;
    const checksBeforeCommit = diagnostics.mock.calls.length;
    commit.resolve(undefined);
    await expect.element(status).toHaveTextContent("Collecting");
    expect(control.element()).toHaveAttribute("aria-checked", "true");
    expect(staleControl).toBe(0);
    expect(checksBeforeCommit).toBe(0);
    expect(read).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledOnce();
  },
);

it("refreshes both visible privacy readouts after another tab changes consent", async () => {
  const other = new BroadcastChannel("celbound.discover");
  try {
    await open.click();
    await expect.element(status).toHaveTextContent("Off");
    read.mockResolvedValue(active);
    other.postMessage(null);
    await expect.element(status).toHaveTextContent("Waiting for first event");
    expect(control.element()).toHaveAttribute("aria-checked", "true");
    await button("Discover privacy").click();
    const summary = page.getByRole("region", { name: "Discover privacy" });
    await expect.poll(() => summary.element().textContent).toMatch(/Seasonal picks\s*On/);
    diagnostics.mockResolvedValue({ seasonal: false, archive: false });
    other.postMessage(null);
    await expect.poll(() => summary.element().textContent).toMatch(/Seasonal picks\s*Off/);
    expect(save).not.toHaveBeenCalled();
  } finally {
    other.close();
  }
});

it("preserves unchanged drafts through tab switches and rechecks a deferred change after Cancel", async () => {
  const other = new BroadcastChannel("celbound.discover");
  try {
    await open.click();
    await providers.click();
    const duration = page.getByRole("radio", { name: "180 days" });
    await duration.click();
    document.dispatchEvent(new Event("visibilitychange"));
    await expect.poll(() => read.mock.calls.length).toBe(2);
    await new Promise(requestAnimationFrame);
    expect(providers.element()).toBeChecked();
    expect(duration.element()).toBeChecked();
    expect(duration.element()).toHaveFocus();
    await control.click();
    read.mockResolvedValue(active);
    other.postMessage(null);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    await expect.element(button("Cancel")).toHaveFocus();
    expect(read).toHaveBeenCalledTimes(2);
    await button("Cancel").click();
    await expect.element(status).toHaveTextContent("Waiting for first event");
    expect(control.element()).toHaveAttribute("aria-checked", "true");
    expect(save).not.toHaveBeenCalled();
  } finally {
    other.close();
  }
});

it("opens a long provider notice at the beginning with the safe action first in tab order", async () => {
  const before = document.documentElement.style.fontSize;
  await page.viewport(360, 800);
  document.documentElement.style.fontSize = "200%";
  try {
    await open.click();
    await providers.click();
    await shortcutDiagnostics.click();
    await control.click();
    const dialog = page.getByRole("dialog");
    const title = dialog.getByRole("heading", { name: "Start collecting?" });
    await expect.element(title).toBeVisible();
    expect(dialog.element().scrollTop).toBe(0);
    await expect.element(title).toHaveFocus();
    await userEvent.tab();
    await expect.element(button("Cancel")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(control).toHaveFocus();
    expect(save).not.toHaveBeenCalled();
  } finally {
    document.documentElement.style.fontSize = before;
  }
});

it("ignores a background status reply that predates a confirmed local save", async () => {
  const older = deferred<ResearchStatus>();
  read.mockResolvedValueOnce(off).mockReturnValueOnce(older.promise);
  save.mockResolvedValueOnce({
    ...active,
    days: 90,
    archive: false,
    expiresAt: since + 90 * 86400000,
  });
  await open.click();
  await expect.element(status).toHaveTextContent("Off");
  window.dispatchEvent(new Event("online"));
  await expect.poll(() => read.mock.calls.length).toBe(2);
  await control.click();
  await button("Start collecting").click();
  await expect.element(status).toHaveTextContent("Waiting for first event");
  older.resolve(off);
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  expect(control.element()).toHaveAttribute("aria-checked", "true");
});

it("separates active follow-up from retained editions and reviews before expiry", async () => {
  read.mockResolvedValue({
    ...active,
    count: 18,
    editions: 3,
    lastAt: since,
    viewsUnder14: 4,
    viewsUnder30: 7,
  });
  save.mockResolvedValue({
    ...off,
    revision: 2,
    count: 18,
    editions: 3,
    lastAt: since,
    expiresAt: active.expiresAt,
  });
  await open.click();
  await expect.element(status).toHaveTextContent("Collecting");
  const text = region.element().textContent;
  expect(text).toMatch(/Views with under 14 days of follow-up\s*4/);
  expect(text).toMatch(/Views with under 30 days of follow-up\s*7/);
  expect(text).toContain("repeat views");
  expect(text).toContain("upper bound");
  expect(text).toContain("2026-09-29 12:00 UTC");
  expect(text).toContain("2027-02-28 12:00 UTC");
  await control.click();
  await button("Stop collecting").click();
  await expect.element(status).toHaveTextContent("Paused");
  expect(region.element().textContent).toContain("Follow-up ended");
  expect(region.element().textContent).not.toContain("Views with under");
});
