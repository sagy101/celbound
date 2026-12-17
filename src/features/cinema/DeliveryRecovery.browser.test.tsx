import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { mount } from "../show/components/catalog-fixture";
import { DeliveryRecovery, type Recovery } from "./DeliveryRecovery";
import "../../ui/tokens.css";
import "../streaming/streaming.css";
import "./cinema.css";

const undo = page.getByRole("button", { name: "Undo" });
const dismiss = page.getByRole("button", { name: "Dismiss" });
let cleanup: () => void;
afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty("font-size");
});

function render(inDirectory = false) {
  const directory = inDirectory ? document.createElement("dialog") : null;
  const anchor = document.createElement("button");
  anchor.textContent = "Return";
  if (directory) {
    directory.className = "watch-listings";
    directory.append(anchor);
    document.body.append(directory);
    directory.showModal();
  } else document.body.append(anchor);
  const restore = vi.fn();
  const recovery: Recovery = { directory, anchor, warn: true };
  function Notices() {
    const [warning, setWarning] = useState<Recovery | "locked">(recovery);
    const receipt = (
      <div role="status" className="cinema-receipt">
        S01E05 marked watched
        <button type="button" onClick={restore}>
          Undo
        </button>
      </div>
    );
    return (
      <DeliveryRecovery recovery={warning === "locked" ? null : warning} onDone={setWarning}>
        {receipt}
      </DeliveryRecovery>
    );
  }
  const unmount = mount(<Notices />);
  cleanup = () => {
    unmount();
    directory?.close();
    directory?.remove();
    anchor.remove();
  };
  return { anchor, restore };
}

function checkHitTarget(button: Element) {
  const box = button.getBoundingClientRect();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(
    button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)),
  ).toBe(true);
}
async function reachable() {
  await document.fonts.ready;
  await Promise.all(document.getAnimations().map((animation) => animation.finished));
  const receipt = page.getByRole("status").element().getBoundingClientRect();
  const warning = page.getByRole("alert").element().getBoundingClientRect();
  expect(receipt.bottom).toBeLessThanOrEqual(warning.top);
  for (const control of [dismiss, undo]) checkHitTarget(control.element());
  const label = document.createRange();
  label.selectNodeContents(undo.element());
  expect(label.getClientRects()).toHaveLength(1);
}

it.each([false, true])(
  "keeps Undo and Dismiss independently reachable with the directory open %s",
  async (inDirectory) => {
    await page.viewport(360, 800);
    const { anchor, restore } = render(inDirectory);
    await reachable();
    await expect.element(dismiss).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect.element(undo).toHaveFocus();
    await undo.click();
    expect(restore).toHaveBeenCalledOnce();
    await dismiss.click();
    await expect.element(dismiss).not.toBeInTheDocument();
    expect(document.activeElement).toBe(anchor);
  },
);

it.each([false, true])(
  "keeps Undo actionable after dismissal at double text with the directory open %s",
  async (inDirectory) => {
    await page.viewport(360, 800);
    document.documentElement.style.fontSize = "200%";
    const { restore } = render(inDirectory);
    await reachable();
    await dismiss.click();
    expect(restore).not.toHaveBeenCalled();
    checkHitTarget(undo.element());
    await undo.click();
    expect(restore).toHaveBeenCalledOnce();
  },
);

it.each([false, true])(
  "keeps Undo actionable when an open directory is removed, warning dismissed %s",
  async (dismissed) => {
    await page.viewport(360, 800);
    const { anchor, restore } = render(true);
    const directory = anchor.closest("dialog");
    if (!directory) throw Error("Missing directory");
    await reachable();
    if (dismissed) await dismiss.click();
    // Navigation can detach an open dialog without dispatching a close event.
    expect(directory.open).toBe(true);
    directory.remove();
    await expect.element(undo).toBeVisible();
    if (dismissed) await expect.element(dismiss).not.toBeInTheDocument();
    else await expect.element(dismiss).toBeVisible();
    await Promise.all(document.getAnimations().map((animation) => animation.finished));
    checkHitTarget(undo.element());
    await undo.click();
    expect(restore).toHaveBeenCalledOnce();
  },
);
