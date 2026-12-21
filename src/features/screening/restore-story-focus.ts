// A disappearing source or guide must not leave focus on the page body.
// A page turn, close or deliberate focus change takes precedence.
export function restoreStoryFocus(control: HTMLElement | null) {
  if (!control) return;
  return () => {
    if (!control.contains(document.activeElement)) return;
    const fallback =
      control.closest(".story-leaf")?.querySelector<HTMLButtonElement>(".story-header > button") ??
      control.closest(".discover-card")?.querySelector<HTMLAnchorElement>("h3 > a");
    queueMicrotask(() => {
      if (fallback?.isConnected && document.activeElement === document.body)
        fallback.focus({ preventScroll: true });
    });
  };
}
