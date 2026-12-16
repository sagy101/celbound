// Chromium can report an unzoomed viewport one float32 step above 1.
const unzoomedScale = 1 + 2 ** -23;

export function viewportZoomed() {
  return (window.visualViewport?.scale ?? 1) > unzoomedScale;
}

// The browser chooses touch-action at contact, before a drag handler can intervene.
export function trackViewportZoom(shell: HTMLElement | null) {
  if (!shell) return;
  const viewport = window.visualViewport;
  const sync = () => {
    shell.toggleAttribute("data-unzoomed", !viewportZoomed());
  };
  sync();
  viewport?.addEventListener("resize", sync);
  return () => viewport?.removeEventListener("resize", sync);
}
