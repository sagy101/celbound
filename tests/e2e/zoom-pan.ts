import { expect, type Locator } from "@playwright/test";

export async function expectZoomPan(target: Locator) {
  const page = target.page();
  const session = await page.context().newCDPSession(page);
  try {
    await target.evaluate((el) => {
      window.scrollBy({ top: el.getBoundingClientRect().top - 230, behavior: "instant" });
    });
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await expect.poll(() => page.evaluate(() => visualViewport?.scale)).toBe(2);
    const { x, y, before } = await target.evaluate((el) => {
      if (!visualViewport) throw Error("Missing visual viewport");
      const box = el.getBoundingClientRect();
      const x = Math.min(box.right, visualViewport.width) - 20;
      const y = box.top + Math.min(50, box.height / 2);
      if (y >= visualViewport.height || !el.contains(document.elementFromPoint(x, y)))
        throw Error("Expected an exposed touch target");
      return { x, y, before: visualViewport.offsetLeft };
    });
    for (let dx = 0; dx <= 120; dx += 20) {
      await session.send("Input.dispatchTouchEvent", {
        type: dx ? "touchMove" : "touchStart",
        touchPoints: [{ x: x - dx, y }],
      });
    }
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect
      .poll(() => page.evaluate(() => visualViewport?.offsetLeft), { timeout: 900 })
      .toBeGreaterThan(before + 30);
  } finally {
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
    await session.detach();
  }
}
