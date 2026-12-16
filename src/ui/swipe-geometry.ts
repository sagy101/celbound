// Leave the outer 32px on each side to the browser's navigation gestures.
export function atBrowserEdge(x: number, viewportWidth: number) {
  return x < 32 || x > viewportWidth - 32;
}

// Travel is signed along the direction chosen during the drag.
export function commitsPageTurn(travel: number, dy: number, pageWidth: number) {
  const threshold = Math.min(110, Math.max(60, pageWidth * 0.19));
  return travel >= threshold && travel > 1.5 * Math.abs(dy);
}
