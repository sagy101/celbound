import { expect, it, onTestFinished } from "vitest";
import { cdp, page } from "vitest/browser";
import { mount, series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

function begin(link: Element) {
  const box = link.getBoundingClientRect();
  const y = box.top + box.height / 2;
  expect(link.contains(document.elementFromPoint(180, y))).toBe(true);
  function touch(type: string, dx: number) {
    const finger = new Touch({ target: link, identifier: 1, clientX: 180 + dx, clientY: y });
    link.dispatchEvent(
      new TouchEvent(type, { bubbles: true, cancelable: true, touches: [finger] }),
    );
  }
  touch("touchstart", 0);
  return (dx: number) => {
    touch("touchmove", dx);
    return link.getBoundingClientRect().left - box.left;
  };
}

// Generated text has no DOM Range. Chromium exposes its individual painted lines.
async function previewLines(label: string) {
  const { documents, strings } = await cdp().send("DOMSnapshot.captureSnapshot", {
    computedStyles: [],
  });
  return documents.flatMap(({ layout, textBoxes }) =>
    textBoxes.layoutIndex.flatMap((index, i) => {
      const text = layout.text[index];
      if (text === undefined || strings[text] !== label) return [];
      const bounds = textBoxes.bounds[i];
      if (!bounds) throw Error("Missing preview line");
      return [bounds];
    }),
  );
}

it.each(["reduce", "no-preference"])(
  "shows the whole swipe preview with %s motion",
  async (motion) => {
    await page.viewport(360, 800);
    const browser = cdp();
    const root = document.documentElement;
    const font = root.style.fontSize;
    const show = series("Midnight Reader");
    const facts = showFacts(show, "2026-12-15");
    const spine = {
      watch: { id: 2, season: 12, episode: 1094 },
      unwatch: { id: 1, season: 12, episode: 1093 },
    };
    const actions = {
      save: () => Promise.reject(new Error("Unexpected save")),
      restore: () => Promise.reject(new Error("Unexpected restore")),
    };
    const cleanup = mount(<Library shows={[{ show, facts, spine }]} actions={actions} />);
    onTestFinished(async () => {
      cleanup();
      root.style.fontSize = font;
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
    });
    await browser.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: motion }],
    });
    const selector = page.getByRole("button", { name: "Spines" });
    await selector.click();
    const link = page.getByRole("link", { name: /Midnight Reader/ }).element();
    const row = link.closest("li");
    if (!row) throw Error("Missing spine");
    await document.fonts.ready;
    for (const scale of [100, 131, 150, 200]) {
      root.style.fontSize = String(scale) + "%";
      for (const [dx, label] of [
        [96, "Watch S12E1094"],
        [-96, "Unwatch S12E1093"],
      ] as const) {
        const move = begin(link);
        const shift = move(dx);
        const lines = await previewLines(label);
        const tile = row.getBoundingClientRect();
        const width = parseFloat(getComputedStyle(row, "::before").width);
        const left = dx > 0 ? tile.left : tile.right - width;
        const travel = motion === "reduce" ? 0 : Math.sign(dx) * width;
        expect(shift).toBeCloseTo(travel, 1);
        expect(lines).toHaveLength(2);
        for (const [x, y, w, h] of lines) {
          if (x === undefined || y === undefined || !w || !h) throw Error("Empty preview");
          expect(x).toBeGreaterThanOrEqual(left);
          expect(x + w).toBeLessThanOrEqual(left + width);
          expect(y).toBeGreaterThanOrEqual(tile.top);
          expect(y + h).toBeLessThanOrEqual(tile.bottom);
        }
        expect(move(dx / 2)).toBeCloseTo(travel / 2, 1);
        expect(row).not.toHaveAttribute("data-armed");
        link.dispatchEvent(new TouchEvent("touchcancel", { bubbles: true }));
        for (const animation of link.getAnimations()) animation.finish();
        expect(selector.element()).toHaveFocus();
      }
    }
  },
);
