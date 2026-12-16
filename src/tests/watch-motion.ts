import { expect, vi } from "vitest";
import { cdp, page, userEvent, type Locator } from "vitest/browser";

export const stillModes = ["Save Data", "2 GB", "reduced motion"] as const;

export async function expectStillWatch(
  mode: (typeof stillModes)[number],
  mark: Locator,
  next: Locator,
  message: RegExp,
) {
  const browser = cdp();
  if (mode === "2 GB")
    Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: 2 });
  else if (mode === "Save Data")
    await browser.send("Emulation.setDataSaverOverride", { dataSaverEnabled: true });
  else
    await browser.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });

  // Observe every start, including effects that end before the receipt renders.
  const animate = vi.spyOn(Element.prototype, "animate");
  function expectStill(phase: string) {
    const starts = animate.mock.calls.flatMap(([, options]) =>
      typeof options === "object" && options.id?.startsWith("watch-") ? [options.id] : [],
    );
    expect.soft(starts, phase).toEqual([]);
    animate.mockClear();
  }
  try {
    mark.element().focus();
    await userEvent.keyboard("{Enter}");
    const undo = page.getByRole("button", { name: "Undo" });
    await expect.element(undo).toBeEnabled();
    await expect.element(page.getByText(message)).toBeVisible();
    await expect.element(next).toHaveFocus();
    expectStill("mark");
    undo.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Watch history restored")).toBeVisible();
    await expect.element(mark).toHaveFocus();
    expectStill("Undo");
  } finally {
    animate.mockRestore();
    if (mode === "2 GB") Reflect.deleteProperty(navigator, "deviceMemory");
    else if (mode === "Save Data") await browser.send("Emulation.setDataSaverOverride", {});
    else await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
}
