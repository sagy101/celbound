// A disappearing source or guide must not leave focus on the page body.
// A page turn, close or deliberate focus change takes precedence.
export function restoreStoryFocus(control: HTMLElement | null) {
  if (!control) return;
  return () => {
    if (!control.contains(document.activeElement)) return;
    const close = control
      .closest(".story-leaf")
      ?.querySelector<HTMLButtonElement>(".story-header > button");
    queueMicrotask(() => {
      if (close?.isConnected && document.activeElement === document.body)
        close.focus({ preventScroll: true });
    });
  };
}
