import { vi } from "vitest";

const rounded = 1.0000001192092896;
export const zoomGestures = [
  { name: "zoom at contact", start: 1.01, end: 1, allowed: false },
  { name: "zoom at release", start: 1, end: 1.01, allowed: false },
  { name: "two fingers", start: 1, end: 1, allowed: false, pinch: true },
  { name: "two scale steps above normal", start: 1.000000238418579, end: 1, allowed: false },
  { name: "normal scale rounding", start: rounded, end: rounded, allowed: true },
];

export function swipeAtScale(
  target: Element,
  from: number,
  to: number,
  y: number,
  { start, end, pinch }: (typeof zoomGestures)[number],
) {
  const viewport = window.visualViewport;
  if (!viewport) throw Error("Missing visual viewport");
  const scale = vi.spyOn(viewport, "scale", "get");
  const point = (clientX: number, identifier = 1) =>
    new Touch({ target, identifier, clientX, clientY: y });
  function send(type: string, changed: Touch, remaining: Touch[]) {
    target.dispatchEvent(
      new TouchEvent(type, {
        bubbles: true,
        cancelable: true,
        touches: remaining,
        changedTouches: [changed],
      }),
    );
  }
  try {
    const origin = point(from);
    const destination = point(to);
    scale.mockReturnValue(start);
    send("touchstart", origin, [origin]);
    scale.mockReturnValue(start === end ? start : 1);
    send("touchmove", destination, [destination]);
    if (pinch) {
      const second = point(from, 2);
      send("touchstart", second, [destination, second]);
      send("touchend", second, [destination]);
    }
    scale.mockReturnValue(end);
    send("touchend", destination, []);
  } finally {
    scale.mockRestore();
  }
}
