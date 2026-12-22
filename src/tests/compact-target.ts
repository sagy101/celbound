import { expect } from "vitest";
import { page, userEvent } from "vitest/browser";

// Sliding sheets can round a 44px rect down by a fraction of a pixel in transit.
// Wait for the sheet itself, leaving any looping animations inside it alone.
export async function waitForSheetMotion(sheet: Element) {
  await Promise.all(sheet.getAnimations().map((motion) => motion.finished));
}

export function expectCompactTargets(...names: string[]) {
  for (const name of names) {
    const button = page.getByRole("button", { name, exact: true }).element();
    const box = button.getBoundingClientRect();
    expect(box.width, name).toBeGreaterThanOrEqual(44);
    expect(box.width, name).toBeLessThanOrEqual(52);
    expect(box.height, name).toBeGreaterThanOrEqual(44);
    expect(button.scrollWidth, name).toBeLessThanOrEqual(button.clientWidth);
  }
}

export function expectFocusedLink(link: Element, href: string) {
  expect(document.activeElement).toBe(link);
  expect(link.getAttribute("href")).toBe(href);
  const box = link.getBoundingClientRect();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(
    link.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
  ).toBe(true);
  return box;
}

// Observe after React, then cancel browser navigation out of the test frame.
export async function expectNativeClick(link: Element, gesture: "Enter" | "modified click") {
  const results: boolean[] = [];
  function observe(event: MouseEvent) {
    results.push(event.target === link && !event.defaultPrevented);
    event.preventDefault();
  }
  document.addEventListener("click", observe);
  try {
    if (gesture === "Enter") {
      await userEvent.keyboard("{Enter}");
      expect(results).toEqual([true]);
    } else {
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 1 }));
      expect(results.pop(), "middle button").toBe(true);
      expect(document.activeElement).toBe(link);
      for (const modifier of ["ctrlKey", "metaKey", "shiftKey", "altKey"]) {
        link.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true, [modifier]: true }),
        );
        expect(results.pop(), modifier).toBe(true);
        expect(document.activeElement).toBe(link);
      }
    }
  } finally {
    document.removeEventListener("click", observe);
  }
}

export function cancelNextClick() {
  document.addEventListener(
    "click",
    (event) => {
      event.preventDefault();
    },
    {
      capture: true,
      once: true,
    },
  );
}
