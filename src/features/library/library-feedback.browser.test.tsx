import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount, series } from "../show/components/catalog-fixture";
import { useWatchFeedback, WatchFeedback } from "../show/components/watch-feedback";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

const show = series("Moonlit Waves");
const shows = [{ show, facts: showFacts(show, "2026-12-14") }];
const message =
  "S01E02 watched · The Last Passenger on the Midnight Express to the City Beneath the Mountains and Other Stories from the Far Shore";
let cleanup: () => void;
afterEach(() => {
  cleanup();
  window.scrollTo(0, 0);
});

async function shelf() {
  await page.viewport(800, 360);
  const root = document.documentElement;
  const previous = root.style.fontSize;
  root.style.fontSize = "200%";
  let store!: ReturnType<typeof useWatchFeedback>;
  function Reader() {
    store = useWatchFeedback();
    return <Library shows={shows} />;
  }
  const unmount = mount(
    <Shell path="/library" date="2026-12-14">
      <WatchFeedback chapter="/library">
        <Reader />
      </WatchFeedback>
    </Shell>,
  );
  cleanup = () => {
    unmount();
    root.style.fontSize = previous;
  };
  await document.fonts.ready;
  return store.finish;
}

function exposed(element: Element) {
  const box = element.getBoundingClientRect();
  return element.contains(
    document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
  );
}

it("leaves a readable Reload message and its actions in reach on the landscape shelf", async () => {
  const finish = await shelf();
  finish("/show/1", {
    kind: "error",
    reload: true,
    message: "Watch not saved. Reload and mark again. · The Long Ride Home",
  });
  const alert = page.getByRole("alert");
  await expect.element(alert).toBeVisible();
  const error = alert.element();
  expect(error.clientHeight).toBeGreaterThanOrEqual(
    Math.ceil(parseFloat(getComputedStyle(error).lineHeight)),
  );
  for (const name of [/Reload/, /Dismiss/]) {
    expect(exposed(page.getByRole("button", { name }).element())).toBe(true);
  }
  await page.getByRole("button", { name: "Dismiss" }).click();
  expect(alert.query()).toBeNull();
});

it.each([false, true])(
  "reveals the newest Undo unless the earlier action has focus · %s",
  async (focused) => {
    const finish = await shelf();
    const first = vi.fn(),
      second = vi.fn();
    finish("/show/1", { kind: "saved", message, undo: first });
    const previous = page
      .getByRole("group", { name: message })
      .getByRole("button", { name: "Undo" });
    await expect.element(previous).toBeVisible();
    if (focused) previous.element().focus();
    const next = "S01E06 watched · River";
    finish("/show/2", { kind: "saved", message: next, undo: second });
    const current = page.getByRole("group", { name: next }).getByRole("button", { name: "Undo" });
    await expect.element(current).toBeInTheDocument();
    const active = focused ? previous : current;
    await expect.poll(() => exposed(active.element()), { timeout: 950 }).toBe(true);
    if (focused) await expect.element(previous).toHaveFocus();
    await active.click();
    expect(focused ? first : second).toHaveBeenCalledOnce();
    expect(focused ? second : first).not.toHaveBeenCalled();
  },
);

it("shows the start of the new receipt after retrying from a scrolled notice", async () => {
  const finish = await shelf();
  finish("/show/1", {
    kind: "error",
    message:
      "Failed to save The Last Passenger on the Midnight Express to the City Beneath the Mountains and Other Stories from the Far Shore. Please try the same episode once more.",
    retry: () => {
      finish("/show/1", { kind: "saved", message, undo: vi.fn() });
    },
  });
  const retry = page.getByRole("button", { name: "Retry" });
  await expect.element(retry).toBeInTheDocument();
  const stack = retry.element().closest(".undo-toast");
  if (!stack) throw Error("Missing notice");
  stack.scrollTop = stack.scrollHeight;
  expect(stack.scrollTop).toBeGreaterThan(0);
  await retry.click();
  const result = page.getByRole("status").filter({ hasText: "S01E02 watched" });
  await expect.element(result).toBeVisible();
  await expect
    .poll(() => result.element().getBoundingClientRect().top - stack.getBoundingClientRect().top, {
      timeout: 950,
    })
    .toBeGreaterThanOrEqual(0);
});
