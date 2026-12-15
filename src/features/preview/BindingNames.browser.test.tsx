import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { mount } from "../show/components/catalog-fixture";
import { Story } from "./Story";
import "../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty("font-size");
});

function visibleWord(label: HTMLLabelElement, word: string) {
  const box = label.getBoundingClientRect();
  const nodes = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const index = node.textContent?.indexOf(word) ?? -1;
    if (index < 0) continue;
    const range = document.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + word.length);
    const rect = range.getBoundingClientRect();
    if (
      rect.height > 0 &&
      rect.left >= box.left &&
      rect.right <= box.right &&
      rect.top >= box.top &&
      rect.bottom <= box.bottom &&
      [rect.top + 1, rect.bottom - 1].every((y) =>
        node.parentElement?.contains(document.elementFromPoint(rect.x + rect.width / 2, y)),
      )
    )
      return true;
  }
  return false;
}

const summer = "On the Final Morning of the Last Week of Summer, the Mail Arrived by ";
const night = "星降る夜の海辺で出会った最後の手紙を届ける旅の記録";

it.each([
  [320, 568, 100, "Summer Rain ", "1", "12", " - Summer"],
  [320, 568, 200, "Autumn Rain ", "1", "12", " - Summer"],
  [320, 568, 100, "Glass Atlas ", "II", "III", " – Winter"],
  [320, 568, 200, "First Treaty Winter", "fell", "fest", ""],
  [390, 844, 125, "Summer Rain ", "2", "3", ""],
  [390, 844, 150, "Summer Rain ", "2", "3", ""],
  [390, 844, 125, "Paper Moon", "!", "!!", ""],
  [320, 568, 100, summer, "Train", "Sea", ""],
  [320, 568, 200, summer, "Train", "Sea", ""],
  [320, 568, 200, "", "Sun", "Sea", " Lanterns"],
  [1440, 900, 100, summer, "Train", "Sea", ""],
  [390, 844, 100, night, "海岸", "山道", ""],
  [320, 568, 100, night + "第", "12", "13", "期 忘れられない思い出"],
  [
    568,
    320,
    100,
    "Letters from the Town of the Midnight Train Season ",
    "2",
    "3",
    " – Summer Voyage",
  ],
  [320, 568, 100, "Chronicles of the Clockwork Forest Season ", "12", "13", ""],
] as const)(
  "distinguishes both adjacent stories at %i × %i at scale %i · %s",
  async (width, height, scale, common, a, b, tail) => {
    await page.viewport(width, height);
    document.documentElement.style.fontSize = String(scale) + "%";
    const turn = vi.fn();
    const previous = { id: "left", title: common + a + tail, stock: "pink" };
    const next = { id: "right", title: common + b + tail, stock: "cyan" };
    cleanup = mount(
      <Story
        title="Glass Atlas"
        id={42}
        poster={null}
        close={vi.fn()}
        guide={{ index: 1, total: 3, turn, previous, next }}
      >
        <button>Plan series</button>
      </Story>,
    );
    await document.fonts.ready;
    await Promise.all(document.getAnimations().map((animation) => animation.finished));
    for (const [binding, word, name, index] of [
      [previous, a, "Previous story", 0],
      [next, b, "Next story", 2],
    ] as const) {
      const control = page.getByRole("button", { name });
      await expect
        .element(control, { timeout: 700 })
        .toHaveAccessibleDescription(new RegExp(binding.title + "$"));
      const label = document.querySelector<HTMLLabelElement>('label[for="' + binding.id + '"]');
      if (!label) throw new Error("Missing neighboring volume");
      if (!tail && (common === "Summer Rain " || common === "Paper Moon"))
        expect.soft(visibleWord(label, common.trim()), common).toBe(true);
      expect.soft(visibleWord(label, word), word).toBe(true);
      expect(label.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
      expect.soft(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
      await userEvent.click(label);
      expect(turn).toHaveBeenLastCalledWith(index, true);
    }
  },
);
