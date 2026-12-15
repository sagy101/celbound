import "../../../ui/tokens.css";
import "../../library/library.css";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { mount } from "./catalog-fixture";
import { useWatchFeedback, WatchFeedback } from "./watch-feedback";
let cleanup: () => void;
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

it("keeps the available watch corrections while the reader is choosing one", async () => {
  function Receipts() {
    const { finish } = useWatchFeedback();
    return (
      <button
        onClick={() => {
          for (const name of ["Pine", "Rain"]) {
            finish(name, { kind: "saved", message: name, undo: vi.fn() });
          }
        }}
      >
        Save
      </button>
    );
  }
  cleanup = mount(
    <WatchFeedback>
      <Receipts />
    </WatchFeedback>,
  );
  const save = page.getByRole("button", { name: "Save", exact: true });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await save.click();
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    undo.nth(0).element().focus();
    await vi.advanceTimersByTimeAsync(5100);
    expect(undo.all()).toHaveLength(2);
    undo.nth(1).element().focus();
    await vi.advanceTimersByTimeAsync(5100);
    expect(undo.nth(1).element()).toHaveFocus();
    save.element().focus();
    await vi.advanceTimersByTimeAsync(5000);
    await expect.element(undo.first()).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

it.each([false, true])(
  "bounds a focused Undo by the original save even after delay and retry (%s)",
  async (retry) => {
    const restore = vi.fn();
    function Receipt() {
      const { begin, finish } = useWatchFeedback();
      return (
        <>
          <button
            onClick={() => {
              begin("Rain", "Saving", { kind: "other" });
            }}
          >
            Start
          </button>
          <button
            onClick={() => {
              finish("Rain", {
                kind: "saved",
                message: "Rain saved",
                undo: () => {
                  begin("Rain", "Restoring", { kind: "other" });
                  finish("Rain", { kind: "error", message: "Offline", undo: true, retry: restore });
                },
              });
            }}
          >
            Saved
          </button>
        </>
      );
    }
    cleanup = mount(
      <WatchFeedback>
        <Receipt />
      </WatchFeedback>,
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Start").click();
    await vi.advanceTimersByTimeAsync(8000);
    await button("Saved").click();
    const undo = button("Undo");
    undo.element().focus();
    await vi.advanceTimersByTimeAsync(40000);
    if (retry) await undo.click();
    const choice = retry ? button("Retry undo") : undo;
    await vi.advanceTimersByTimeAsync(11999);
    expect(choice.element()).toHaveFocus();
    await vi.advanceTimersByTimeAsync(1);
    await expect.element(choice, { timeout: 750 }).not.toBeInTheDocument();
    expect(page.getByText("This undo is no longer available.").element()).toBeVisible();
    expect(button("Dismiss").element()).toHaveFocus();
    expect(restore).not.toHaveBeenCalled();
  },
);

it("rechecks a backgrounded tab before attempting a stale restore", async () => {
  const restore = vi.fn();
  function Receipt() {
    const { finish } = useWatchFeedback();
    return (
      <button
        onClick={() => {
          finish("Rain", { kind: "saved", message: "Rain saved", undo: restore });
        }}
      >
        Save
      </button>
    );
  }
  cleanup = mount(
    <WatchFeedback>
      <Receipt />
    </WatchFeedback>,
  );
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  undo.element().focus();
  vi.setSystemTime(Date.now() + 60000);
  await undo.click();
  expect(restore).not.toHaveBeenCalled();
  await expect.element(page.getByRole("button", { name: "Dismiss" })).toHaveFocus();
});

it("keeps the focused Dismiss inside a short landscape receipt at double type", async () => {
  await page.viewport(800, 360);
  const style = document.documentElement.style;
  const previous = style.fontSize;
  style.fontSize = "200%";
  function Library() {
    const { finish } = useWatchFeedback();
    return (
      <button
        className="library-shelf"
        onClick={() => {
          finish("Rain", {
            kind: "saved",
            message: "The longest journey by train ".repeat(9),
            undo: vi.fn(),
          });
        }}
      >
        Save
      </button>
    );
  }
  cleanup = mount(
    <main>
      <WatchFeedback>
        <Library />
      </WatchFeedback>
    </main>,
  );
  try {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    page.getByRole("button", { name: "Undo", exact: true }).element().focus();
    await vi.advanceTimersByTimeAsync(60000);
    const close = page.getByRole("button", { name: "Dismiss" });
    await expect.element(close, { timeout: 750 }).toHaveFocus();
    const el = close.element();
    const receipt = el.closest(".undo-toast");
    if (!receipt) throw Error("Missing receipt");
    const bounds = receipt.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    expect(box.bottom).toBeLessThanOrEqual(bounds.bottom);
    expect(box.top).toBeGreaterThanOrEqual(bounds.top);
    expect(
      el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
    ).toBe(true);
  } finally {
    style.fontSize = previous;
  }
});
