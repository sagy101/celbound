import { exposed, exposedArea } from "../../ui/focus-visible";
import { shelfReadingArea } from "../../ui/shelf-reading-area";
import { viewportZoomed } from "../../ui/viewport-zoom";

// Go to the printed Undo buttons in reading order. Only the button itself
// can change history, even if another save finishes while choosing a receipt.
export function receiptShortcut() {
  let origin: HTMLElement | null = null;
  return (event: KeyboardEvent, prefix: boolean) => {
    const active = document.activeElement;
    if (!active?.matches(".watch-undo")) origin = null;
    if (event.repeat || event.shiftKey || !(active instanceof HTMLElement)) return false;
    if (event.key === "Escape" && origin) {
      // A tall spine can leave the title or action readable while its padding is clipped.
      const target = origin.matches("[data-volume] > a")
        ? (origin.querySelector("h3") ?? origin)
        : origin;
      const visible = target.matches("[data-volume] > button")
        ? exposedArea(target, shelfReadingArea(target))
        : exposed(target);
      if (origin.isConnected && visible) origin.focus({ preventScroll: true });
      // A background click, removal or a deliberate scroll can leave no visible return target.
      if (document.activeElement === active) active.blur();
      origin = null;
      return true;
    }
    if (!prefix || event.key.toLowerCase() !== "z") return false;
    const choices = Array.from(
      document.querySelectorAll<HTMLElement>(".undo-toast .watch-undo:enabled"),
    );
    const index = choices.indexOf(active);
    const button = choices[index + 1] ?? choices[0];
    if (!button) return false;
    if (index === -1) origin = active;
    // At pinch zoom, the fixed stack can lie outside the visual viewport.
    button.focus({ preventScroll: !viewportZoomed() });
    // A sticky Undo can be in view with its episode caption still clipped.
    // Move only the receipt stack and stop any scroll from a newer save.
    const row = button.closest<HTMLElement>('[role="group"]');
    const stack = row?.parentElement;
    if (row && stack && stack.scrollHeight > stack.clientHeight) {
      const top = row.offsetTop - parseFloat(getComputedStyle(stack).paddingTop);
      stack.scrollTo({ top, behavior: "instant" });
    }
    return true;
  };
}
