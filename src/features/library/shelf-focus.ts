import { exposedArea } from "../../ui/focus-visible";
import { shelfReadingArea } from "../../ui/shelf-reading-area";
import { viewportZoomed } from "../../ui/viewport-zoom";

// Native Tab scrolling sees the viewport, but the toolbar and tabs can both
// wrap over the focused row. On keyboard return keep any readable crop.
export function revealShelfFocus(
  control: HTMLElement,
  toolbar: HTMLElement | null,
  reason: "tab" | "return" | "rotate" = "tab",
) {
  if (!toolbar || (reason === "tab" && !control.matches(":focus-visible"))) return;
  // The toolbar sticks at the top as the chapter heading scrolls out.
  const top = toolbar.getBoundingClientRect().height;
  const dock = document.querySelector(".mast")?.getBoundingClientRect();
  const receipt = document.querySelector(".undo-toast")?.getBoundingClientRect();
  const bottom = Math.min(
    dock && dock.top > 0 ? dock.top : innerHeight,
    receipt?.top ?? innerHeight,
  );
  const room = bottom - top;
  if (room <= 0) return;
  const box = control.getBoundingClientRect();
  const target = reason === "return" || box.height + 12 > room ? shelfReadingArea(control) : box;
  if (reason === "return") {
    if (target.top >= top && target.bottom <= bottom) return;
    // A spine action can be readable beside the receipt even below its top edge.
    if (control instanceof HTMLButtonElement && exposedArea(control, target)) return;
  }
  const pad = Math.max(0, Math.min(7, (room - target.height) / 2));
  const y = Math.max(top + pad, Math.min(target.top, bottom - pad - target.height));
  const delta = Math.round(target.top - y);
  if (delta) window.scrollBy({ top: delta, behavior: "instant" });
}

export type FollowTab = (from: EventTarget, control: HTMLElement, before: number) => void;

// The latest watch can re-sort a volume away from the keyboard. Follow its
// old slot only when the reader hasn't moved to another control in the meantime.
export function holdSlot(button: HTMLButtonElement, target: string) {
  const row = button.closest("li");
  const shelf = row?.parentElement;
  const section = shelf?.parentElement;
  let empty: Element | null = null;
  const divider = row?.nextElementSibling?.matches(".shelf-divider")
    ? row.nextElementSibling
    : null;
  const original =
    row && shelf ? Array.from(shelf.querySelectorAll("[data-volume]")).indexOf(row) : -1;
  let tabbedSlot: number | undefined;
  let box = button.getBoundingClientRect();
  let top = window.scrollY;
  let center = top + box.top + box.height / 2;
  // A shorter receipt can clamp the document before the final order arrives.
  // Follow only that new limit. A reader scrolling away still cancels the return.
  function clamp() {
    if (
      window.scrollY < top &&
      Math.abs(document.documentElement.scrollHeight - innerHeight - window.scrollY) < 1
    )
      top = window.scrollY;
  }
  function restore(): FollowTab | undefined {
    clamp();
    if (
      !shelf ||
      !section?.isConnected ||
      document.visibilityState !== "visible" ||
      window.scrollY !== top ||
      (document.activeElement !== document.body && document.activeElement !== button)
    )
      return;
    // The last matching book can take the whole list with it. Keep this
    // receipt in reach until Undo remounts the original episode command.
    if (!shelf.isConnected) {
      if (!empty) {
        empty = section.querySelector(".library-no-results");
        if (empty)
          section
            .closest("main")
            ?.querySelector<HTMLButtonElement>(`[data-watch-target="${target}"]`)
            ?.focus({ preventScroll: !viewportZoomed() });
        return;
      }
      const action = button.hasAttribute("data-watch") ? "data-watch" : "data-unwatch";
      const next = section.querySelector<HTMLButtonElement>(
        `[data-volume="${String(row.dataset.volume)}"] [${action}]`,
      );
      if (!next || next.disabled || next.ariaLabel !== button.ariaLabel) return;
      next.focus({ preventScroll: !viewportZoomed() });
      return;
    }
    // Only look through our own save receipt. A different overlay owns focus.
    const hit = document
      .elementsFromPoint(box.left + box.width / 2, center - top)
      .find((element) => !element.closest(".undo-toast"));
    let fallback: Element | undefined;
    if (hit?.closest("ul") !== shelf) {
      // Removing the final group headings can put the old command below the
      // entire shelf. Keep its reading position only if a book is still there.
      if (original < 0 || center - top < shelf.getBoundingClientRect().bottom) return;
      const books = shelf.querySelectorAll("[data-volume]");
      const index = Math.min(original, books.length - 1);
      fallback = books[index];
      const title = fallback?.querySelector("h3");
      if (!title) return;
      const rect = title.getBoundingClientRect();
      if (
        !title.contains(
          document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
        )
      )
        return;
      // Undo can put the missing last result back. Keep its original ordinal.
      tabbedSlot = original;
    }
    // A status change can leave a heading or a gap in the last row.
    // After Tab, the new hit point may be on a much taller neighbour when
    // Undo puts the original book back. Keep the same place in the shelf.
    const slot =
      fallback ??
      (tabbedSlot === undefined
        ? (hit?.closest("[data-volume]") ?? divider?.nextElementSibling)
        : shelf.querySelectorAll("[data-volume]").item(tabbedSlot));
    if (slot?.parentElement !== shelf) return;
    const next =
      slot === row && button.isConnected && !button.disabled ? button : slot.querySelector("a");
    if (!next) return;
    next.focus({ preventScroll: true });
    revealShelfFocus(
      next,
      shelf.parentElement?.querySelector(".library-toolbar") ?? null,
      "return",
    );
    // Focusing the saved slot may scroll it clear of the receipt. Compare a
    // later keyboard Undo with that position, preserving any reader scroll.
    top = window.scrollY;
    // Tab may reveal both episode buttons on this spine before reaching Undo.
    // Accept only the scroll made by that reveal, never earlier reader movement.
    return (from, control, before) => {
      if (
        before !== top ||
        !(from instanceof Node) ||
        !slot.contains(from) ||
        !slot.contains(control)
      )
        return;
      top = window.scrollY;
      // On a tall book the first button can now be behind the sticky toolbar.
      tabbedSlot ??= Array.from(shelf.querySelectorAll("[data-volume]")).indexOf(slot);
      box = shelfReadingArea(control);
      center = top + box.top + box.height / 2;
    };
  }
  return { clamp, restore, isCurrent: () => (empty ?? shelf)?.isConnected };
}
