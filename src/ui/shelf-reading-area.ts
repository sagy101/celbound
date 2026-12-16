// Tall spines stretch a button around its two lines. Reveal the verb and
// episode together when the entire hit area no longer fits.
export function shelfReadingArea(control: HTMLElement) {
  if (!(control instanceof HTMLButtonElement))
    return (control.querySelector("h3") ?? control).getBoundingClientRect();
  const contents = document.createRange();
  contents.selectNodeContents(control);
  return contents.getBoundingClientRect();
}
