import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { SourceSheet, type SourceStatus } from "./SourceSheet";

const title = "Sky Courier · S01E06 · Beyond the Cloud Line";
const sheet = page.getByRole("dialog", { name: title });
const action = (name: string) => sheet.getByRole("button", { name, exact: true });
const permission = sheet.getByRole("checkbox", { name: /permission.*ad-free/i });
let cleanup: () => void;
afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty("font-size");
});

function render(initial: SourceStatus, listings = false, multiple = false) {
  const host = document.createElement("div");
  const parent = document.createElement("dialog");
  const close = document.createElement("button");
  close.setAttribute("aria-label", "Close");
  const trigger = document.createElement("button");
  trigger.textContent = "Find a stream for S01E06";
  parent.append(close, trigger);
  document.body.append(parent, host);
  parent.showModal();
  trigger.focus();
  const root = createRoot(host);
  const dismiss = () => {
    root.render(null);
  };
  const onListings = vi.fn(dismiss);
  const callbacks = {
    onPlay: vi.fn(),
    onRetry: vi.fn(),
    onCancel: vi.fn(),
    onClose: vi.fn(dismiss),
    ...(listings && { onListings }),
  };
  cleanup = () => {
    root.unmount();
    parent.close();
    parent.remove();
    host.remove();
  };
  function update(status: SourceStatus, progress?: number) {
    flushSync(() => {
      root.render(
        <SourceSheet
          {...callbacks}
          preferences={{ audio: "he", subtitles: "off" }}
          options={
            multiple
              ? [1080, 720].map((quality, index) => ({
                  filename: "Sky Courier 2024 S01E06 " + String(quality) + "p.mp4",
                  hash: String(index).repeat(40),
                  fileIndex: 0,
                  bytes: 20_000_000,
                  observedAt: null,
                  seeders: null,
                }))
              : []
          }
          title={title}
          trigger={trigger}
          status={status}
          progress={progress}
        />,
      );
    });
  }
  update(initial);
  return { ...callbacks, onListings, trigger, close, update };
}

it("requires a fresh decision to start a transfer and a separate decision to play", async () => {
  const { onPlay, onRetry, update } = render("searching");
  await expect.element(action("Cancel")).toHaveFocus();
  expect(sheet.getByRole("button").all()).toHaveLength(1);
  update("preparable");
  expect(sheet.getByRole("status").element().textContent).toMatch(/Real-Debrid/);
  const prepare = action("Start transfer");
  await expect.element(prepare).toBeDisabled();
  expect(action("Play").all()).toHaveLength(0);
  await permission.click();
  expect(onPlay).not.toHaveBeenCalled();
  await expect.element(prepare).toBeEnabled();
  await prepare.click();
  expect(onPlay).toHaveBeenCalledOnce();
  await expect.element(prepare).toBeDisabled();
  update("opening", 37);
  await expect.element(action("Cancel")).toHaveFocus();
  await expect.element(sheet.getByRole("progressbar")).toHaveAttribute("value", "37");
  expect(permission.all()).toHaveLength(0);
  update("ready");
  expect(prepare.all()).toHaveLength(0);
  await expect.element(action("Play")).toBeDisabled();
  await expect.element(permission).not.toBeChecked();
  await permission.click();
  await action("Play").click();
  expect(onPlay).toHaveBeenCalledTimes(2);
  expect(onRetry).not.toHaveBeenCalled();
});

it.each(["failed", "missing"] as const)(
  "offers a deliberate recheck for %s without playing or navigating",
  async (status) => {
    const { onPlay, onRetry, update } = render("ready");
    await permission.click();
    update(status);
    expect(sheet.getByRole("status").element().textContent).toMatch(/Where to watch/);
    expect(sheet.getByRole("link").all()).toHaveLength(0);
    expect(permission.all()).toHaveLength(0);
    expect(onRetry).not.toHaveBeenCalled();
    await action("Retry").click();
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onPlay).not.toHaveBeenCalled();
    update("ready");
    await expect.element(action("Play")).toBeDisabled();
  },
);

it("offers listings without retrying an uncertain transfer", async () => {
  const { update, trigger, onPlay, onRetry, onCancel, onClose, onListings } = render(
    "preparable",
    true,
  );
  await permission.click();
  update("reconcile");
  expect(sheet.getByRole("status").element().textContent).toMatch(/Don’t retry.+Real-Debrid/);
  expect(action("Retry").all()).toHaveLength(0);
  expect(action("Start transfer").all()).toHaveLength(0);
  expect(action("Where to watch").all()).toHaveLength(1);
  await expect.element(action("Close")).toHaveFocus();
  await userEvent.tab();
  await expect.element(action("Where to watch")).toHaveFocus();
  expect(onListings).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  await expect.element(sheet).not.toBeInTheDocument();
  expect(document.activeElement).toBe(trigger);
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onListings).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
  expect(onPlay).not.toHaveBeenCalled();
  expect(onRetry).not.toHaveBeenCalled();
});

it.each([
  ["reconcile", /check your Real-Debrid account/i],
  ["stale", /Where to watch/],
] as const)("only Close for %s without listings", async (status, message) => {
  const { onPlay, onRetry, onCancel, onClose, trigger } = render(status);
  expect(sheet.getByRole("status").element().textContent).toMatch(message);
  expect(sheet.getByRole("button").all()).toHaveLength(1);
  await action("Close").click();
  await expect.element(sheet).not.toBeInTheDocument();
  expect(document.activeElement).toBe(trigger);
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
  expect(onPlay).not.toHaveBeenCalled();
  expect(onRetry).not.toHaveBeenCalled();
});

it.each(["no-preference", "reduce"])(
  "cancels immediately and returns focus on Escape with motion %s",
  async (motion) => {
    const browser = cdp();
    await browser.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: motion }],
    });
    try {
      const { trigger, onClose, onCancel } = render("searching");
      expect(sheet.element().getAnimations().length > 0).toBe(motion !== "reduce");
      await userEvent.keyboard("{Escape}");
      expect(onCancel).toHaveBeenCalledOnce();
      await expect.element(sheet).not.toBeInTheDocument();
      expect(onClose).toHaveBeenCalledOnce();
      expect(document.activeElement).toBe(trigger);
    } finally {
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);

it("returns to the underlying directory on Back if readiness replaced the trigger", async () => {
  const { trigger, close, onCancel } = render("opening");
  trigger.remove();
  window.dispatchEvent(new PopStateEvent("popstate"));
  await expect.element(sheet).not.toBeInTheDocument();
  expect(onCancel).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(close);
});

it("keeps consent and cancellation reachable at double text", async () => {
  await page.viewport(360, 800);
  document.documentElement.style.fontSize = "200%";
  render("preparable");
  await document.fonts.ready;
  const dialog = sheet.element();
  await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
  expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
  for (const control of dialog.querySelectorAll("button,label")) {
    expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
  const text = document.createRange();
  text.selectNodeContents(action("Close").element());
  expect(text.getClientRects()).toHaveLength(1);
  await permission.click();
  await expect.element(action("Start transfer")).toBeEnabled();
  await action("Close").click();
  await expect.element(sheet).not.toBeInTheDocument();
});

it("reveals the new decision and stamps consent, keeping the status readable", async () => {
  const { update } = render("searching");
  update("ready");
  const status = sheet.getByRole("status").element();
  expect(
    status.getAnimations({ subtree: true }).some((motion) => motion.playState === "running"),
  ).toBe(true);
  await permission.click();
  const play = action("Play").element();
  expect(
    play.getAnimations({ subtree: true }).some((motion) => motion.playState === "running"),
  ).toBe(true);
  await expect.element(action("Play")).toBeEnabled();
});

it("requires a new confirmation for each release and delivers only the chosen file", async () => {
  const { onPlay } = render("ready", false, true);
  const options = sheet.getByRole("radio");
  await expect.element(permission).toBeDisabled();
  const play = action("Play");
  await expect.element(play).toBeDisabled();
  await options.nth(0).click();
  await permission.click();
  await expect.element(play).toBeEnabled();
  await options.nth(1).click();
  await expect.element(permission).not.toBeChecked();
  await expect.element(play).toBeDisabled();
  expect(onPlay).not.toHaveBeenCalled();
  await permission.click();
  await play.click();
  expect(onPlay).toHaveBeenCalledExactlyOnceWith(1);
});

it("shows the episode's audio and caption settings on a single release without an extra step", async () => {
  render("ready");
  await expect.element(sheet.getByRole("img", { name: "Hebrew audio unverified" })).toBeVisible();
  await expect.element(sheet.getByRole("img", { name: "Subtitles off" })).toBeVisible();
  expect(sheet.getByRole("radio").all()).toHaveLength(0);
  await permission.click();
  await expect.element(action("Play")).toBeEnabled();
});
