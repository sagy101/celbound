type Click = Pick<
  MouseEvent,
  "defaultPrevented" | "button" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"
>;

// Keyboard activation also uses button 0. Leave modified clicks to the browser.
export function isNavigationClick(event: Click) {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.altKey
  );
}
