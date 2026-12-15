import { useLayoutEffect, useRef, type ReactNode } from "react";
import { animate } from "motion/mini";
import { spring } from "motion";
import { canAnimate, claimCanvas, observeMotion } from "./motion-policy";
import { renderBloom } from "./bloom-renderer";
import "./effects.css";

// The print and the WebGL canvas must cover the pixels of the outgoing still.
// A contained illustration can have paper on either side or above and below.
function illustrationBounds(image: HTMLImageElement) {
  const box = image.getBoundingClientRect();
  const scale = Math.min(box.width / image.naturalWidth, box.height / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  return {
    left: box.left + (box.width - width) / 2,
    top: box.top + (box.height - height) / 2,
    width,
    height,
  };
}

function stamp(art: HTMLElement, button: HTMLButtonElement, release: () => void) {
  const texture = art.querySelector<HTMLImageElement>(":scope > img");
  const panel = art.getBoundingClientRect();
  const inset = texture?.naturalWidth && getComputedStyle(texture).objectFit === "contain";
  const rect = inset ? illustrationBounds(texture) : panel,
    style = getComputedStyle(art),
    stock = style.getPropertyValue("--stock"),
    ink = style.getPropertyValue("--ink");
  const film = document.createElement("div");
  film.className = "print-film";
  if (inset) film.dataset.inset = "";
  film.setAttribute("aria-hidden", "true");
  Object.assign(film.style, {
    left: String(rect.left - panel.left) + "px",
    top: String(rect.top - panel.top) + "px",
    width: String(rect.width) + "px",
    height: String(rect.height) + "px",
    backgroundColor: stock,
  });
  const card = art.closest<HTMLElement>("[data-ready-episode]");
  const episode = card?.dataset.readyEpisode;
  const clone = texture?.cloneNode(false),
    img = clone instanceof HTMLImageElement ? clone : null;
  if (img) {
    img.loading = "eager";
    film.append(img);
  }
  // Keep the outgoing image beneath the live label as the next still loads.
  art.append(film);
  const bounce = animate(
    button,
    { scale: [0.78, 1] },
    { type: spring, stiffness: 420, damping: 16 },
  );
  let dropGL: (() => void) | null = null,
    returnCanvas: (() => void) | null = null;
  const start = performance.now();
  const frame = requestAnimationFrame(() => {
    if (texture?.crossOrigin !== "anonymous" || !texture.complete || !texture.naturalWidth) return;
    returnCanvas = claimCanvas();
    if (!returnCanvas) return;
    const canvas = document.createElement("canvas");
    film.append(canvas);
    dropGL = renderBloom(canvas, texture, stock, ink, start);
    if (!dropGL) {
      canvas.remove();
      returnCanvas();
      returnCanvas = null;
    }
  });
  const stop = () => {
    clearTimeout(end);
    cancelAnimationFrame(frame);
    bounce.cancel();
    window.removeEventListener("scroll", stop, true);
    window.removeEventListener("resize", stop);
    stopPolicy();
    dropGL?.();
    dropGL = null;
    returnCanvas?.();
    returnCanvas = null;
    film.remove();
    release();
  };
  const stopPolicy = observeMotion(() => {
    if (!canAnimate()) stop();
  });
  const end = window.setTimeout(stop, 350);
  window.addEventListener("scroll", stop, true);
  window.addEventListener("resize", stop);
  return {
    stop,
    // Retire the outgoing print if its show left the queue or the original
    // episode is actionable again after a failed save or a quick Undo.
    stale: () =>
      !button.isConnected ||
      (!button.disabled &&
        card?.dataset.readyEpisode === episode &&
        art.querySelector<HTMLImageElement>(":scope > img")?.src === texture?.src),
  };
}
export function ScreentoneBloom({ children }: { children: ReactNode }) {
  const active = useRef<ReturnType<typeof stamp> | null>(null);
  useLayoutEffect(() => {
    if (active.current?.stale()) active.current.stop();
  });
  useLayoutEffect(
    () => () => {
      active.current?.stop();
    },
    [],
  );
  return (
    <div
      className="print-surface"
      // Stamp after the tick has accepted the press, before React paints the next card.
      onClick={(e) => {
        const button = e.target instanceof Element ? e.target.closest("button.tick") : null;
        const art = button?.closest(".card-art");
        if (
          !(button instanceof HTMLButtonElement) ||
          button.disabled ||
          !(art instanceof HTMLElement) ||
          !canAnimate()
        )
          return;
        active.current?.stop();
        active.current = stamp(art, button, () => {
          active.current = null;
        });
      }}
    >
      {children}
    </div>
  );
}
