function focusClose(control: HTMLElement) {
  control.closest("dialog[open]")?.querySelector<HTMLButtonElement>("header button")?.focus();
}

// A background refresh can remove a control or hide the entire listings panel.
// Release focus only if it still belongs to the departing control.
export function restoreViewingFocus(control: HTMLElement | null) {
  if (!control) return;
  return () => {
    if (control.contains(document.activeElement)) focusClose(control);
  };
}

export function ViewingAction({
  children,
  onPress,
  opensDialog,
}: {
  children: string;
  onPress: () => void;
  opensDialog?: boolean;
}) {
  return (
    <button
      ref={restoreViewingFocus}
      type="button"
      className="paper-button"
      aria-haspopup={opensDialog ? "dialog" : undefined}
      onClick={(event) => {
        // The native Settings dialog remembers its opener before any controls disappear.
        focusClose(event.currentTarget);
        onPress();
      }}
    >
      {children}
    </button>
  );
}
