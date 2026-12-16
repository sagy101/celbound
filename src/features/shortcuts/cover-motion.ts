import { canAnimate, observeMotion } from "../../ui/effects/motion-policy";

const permitted = () => canAnimate() && !document.querySelector("dialog[open]");

function poster(path: string, show: string) {
  const selector =
    path === "/library"
      ? '.library-grid[data-layout="Posters"] a[href="' + show + '"]'
      : ".show-cover";
  const image = document.querySelector<HTMLImageElement>(selector + " .show-print-poster > img");
  if (!image?.naturalWidth) return;
  const box = image.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  if (!hit || !image.parentElement?.contains(hit)) return;
  return { src: image.currentSrc, box, image };
}

// Keep the movement inside the print. Its frame, title and controls stay in place.
function settle(image: HTMLImageElement, from: DOMRect, to: DOMRect) {
  const x = Math.sign(from.x + from.width / 2 - to.x - to.width / 2) * 5;
  const y = Math.sign(from.y + from.height / 2 - to.y - to.height / 2) * 5;
  return image.animate(
    [{ transform: `translate(${String(x)}%, ${String(y)}%) scale(1.18)` }, { transform: "none" }],
    { id: "cover-transfer", duration: 210, easing: "cubic-bezier(.22,.72,.24,1)" },
  );
}

export function coverMotion() {
  let source: { show: string; to: string; at: number; src: string; box: DOMRect } | undefined;
  let running: Animation | undefined;
  let release: (() => void) | undefined;
  let frame = 0;
  // A scroll event may come from restoring the saved shelf position on Back.
  const events = ["pointerdown", "keydown", "wheel"];
  function cancel() {
    source = undefined;
    release?.();
    release = undefined;
    cancelAnimationFrame(frame);
    if (running) {
      running.onfinish = null;
      running.oncancel = null;
      running.cancel();
    }
    running = undefined;
    for (const event of events) document.removeEventListener(event, cancel);
  }
  function start(from: string, to: string) {
    cancel();
    const show = from === "/library" ? to : to === "/library" ? from : "";
    if (!/^\/show\/\d+$/.test(show) || !permitted()) return;
    const cover = poster(from, show);
    if (!cover) return;
    source = { show, to, at: performance.now(), src: cover.src, box: cover.box };
    release = observeMotion(cancel);
    for (const event of events) document.addEventListener(event, cancel, { passive: true });
  }
  function finish(path: string) {
    const origin = source;
    if (!origin) return;
    if (origin.to !== path) {
      cancel();
      return;
    }
    source = undefined;
    frame = requestAnimationFrame(() => {
      if (!permitted() || performance.now() - origin.at > 350) {
        cancel();
        return;
      }
      const dest = poster(path, origin.show);
      if (dest?.src !== origin.src) {
        cancel();
        return;
      }
      running = settle(dest.image, origin.box, dest.box);
      running.onfinish = cancel;
      running.oncancel = cancel;
    });
  }
  return { start, finish, cancel };
}
