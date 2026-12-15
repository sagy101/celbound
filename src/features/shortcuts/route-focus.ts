import { exposed } from "../../ui/focus-visible";

export function focusArrival(path: string, departure: Element | null) {
  if (document.hidden || document.querySelector("dialog[open]")) return;
  const focused = document.activeElement;
  // Back can restore the old results offset after Search focused its field.
  if (
    path === "/search" &&
    focused instanceof HTMLInputElement &&
    focused.matches(".search-field input")
  ) {
    if (!exposed(focused)) focused.scrollIntoView({ block: "center", behavior: "instant" });
    return;
  }
  const staleTab = focused === departure && focused?.matches(".mast nav a:not([aria-current])");
  if (path.startsWith("/show/") && (focused === document.body || staleTab)) {
    let heading = Array.from(document.querySelectorAll<HTMLElement>(".show-title h2, .appbar h1"))
      .reverse()
      .find(exposed);
    // A restored guide can be far below both titles. Leave the persistent rail
    // for a visible, non-actionable heading so Back can return to the shelf.
    if (!heading) {
      heading = Array.from(
        document.querySelectorAll<HTMLElement>(".show-guide :is(h2, h3, h4), .show-settings h2"),
      ).find(exposed);
      if (heading) heading.tabIndex = -1;
    }
    heading?.focus({ preventScroll: true });
    return;
  }
  if (!staleTab) return;
  const tab = document.querySelector<HTMLElement>('.mast nav a[aria-current="page"]');
  tab?.focus({ preventScroll: true });
  const rail = tab?.closest(".mast");
  if (!tab || !rail || rail.scrollHeight <= rail.clientHeight) return;
  const { top, bottom } = tab.getBoundingClientRect();
  const bounds = rail.getBoundingClientRect();
  if (top < bounds.top || bottom > bounds.bottom)
    rail.scrollBy({
      top: top < bounds.top ? top - bounds.top : bottom - bounds.bottom,
      behavior: "instant",
    });
}
