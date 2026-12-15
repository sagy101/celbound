import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { cardPose } from "./card-physics";
import { canAnimate, claimCanvas, motionAllowed, observeMotion } from "./motion-policy";
import { isNavigationClick } from "../navigation-click";
import { Icon } from "../primitives/icon";
import { useGestureCancel } from "../use-gesture-cancel";
import "./effects.css";

interface CoverProps {
  src: string;
  title?: string;
  alt: string;
  label: string;
  href?: string;
  onOpen?: (() => void) | undefined;
  opensDialog?: boolean;
  onUnavailable?: (focused: boolean) => void;
}
export function KeyVisualCard(props: CoverProps) {
  return <Volume key={props.src} {...props} />;
}

function Volume({ src, title, alt, label, href, opensDialog, onUnavailable, onOpen }: CoverProps) {
  const interactive = useSyncExternalStore(observeMotion, motionAllowed, () => false);
  const host = useRef<HTMLElement>(null),
    pose = useRef(cardPose()),
    invalidate = useRef<(() => void) | null>(null);
  const poster = useRef<HTMLImageElement>(null);
  // SVGs are rasterized at layout size by the browser, which can clip a texture upload.
  const [displayOnly, setDisplayOnly] = useState(() =>
    /^(?:data:image\/svg\+xml)|\.svg(?:$|[?#])/i.test(src),
  );
  const [ready, setReady] = useState(false);
  // decode() also settles cached images that loaded or failed before hydration.
  const unavailable = useEffectEvent(() => {
    onUnavailable?.(document.activeElement === host.current);
  });
  useEffect(() => {
    const image = poster.current;
    if (!image) return;
    let current = true;
    void image.decode().then(
      () => {
        if (current) setReady(true);
      },
      () => {
        if (!current) return;
        if (displayOnly) unavailable();
        else setDisplayOnly(true);
      },
    );
    return () => {
      current = false;
    };
  }, [displayOnly, interactive]);
  const suppressClick = useRef(false);
  const drag = useRef<{
    startY: number;
    x: number;
    startX: number;
    time: number;
    speed: number;
  } | null>(null);
  useEffect(() => {
    const el = host.current,
      image = poster.current;
    if (!el || !image || !ready || displayOnly || !interactive) return;
    let visible = false,
      active: (() => void) | null = null;
    function sync() {
      if (!el || !image) return;
      if (!visible || !canAnimate()) {
        active?.();
        return;
      }
      if (active) return;
      const release = claimCanvas();
      if (!release) return;
      const controller = new AbortController(),
        canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      canvas.className = "key-visual-scene";
      el.append(canvas);
      const stop = () => {
        controller.abort();
        canvas.remove();
        release();
        invalidate.current = null;
        active = null;
      };
      active = stop;
      canvas.addEventListener("webglcontextlost", stop, { once: true, signal: controller.signal });
      void import("./cover-scene")
        .then(async (scene) => {
          if (controller.signal.aborted) return;
          const draw = await scene.mountCover(
            canvas,
            image,
            pose.current,
            controller.signal,
            title,
          );
          if (canvas.isConnected) invalidate.current = draw;
        })
        .catch(() => {
          if (!controller.signal.aborted) stop();
        });
    }
    const observer = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      sync();
    });
    observer.observe(el);
    const stopPolicy = observeMotion(sync);
    return () => {
      observer.disconnect();
      stopPolicy();
      active?.();
    };
  }, [ready, displayOnly, interactive, title]);
  function redraw() {
    const p = pose.current;
    // The HTML cover stays interactive if the GPU or cross-origin texture is unavailable.
    host.current?.style.setProperty("--key-y", String(p.targetY * 0.85) + "rad");
    host.current?.style.setProperty("--key-x", String(p.targetX * 0.85) + "rad");
    invalidate.current?.();
  }
  function settle() {
    const p = pose.current;
    p.targetX = 0;
    p.targetY = 0;
    redraw();
  }
  function move(e: PointerEvent<HTMLElement>) {
    if (
      drag.current &&
      Math.hypot(e.clientX - drag.current.startX, e.clientY - drag.current.startY) > 6
    )
      suppressClick.current = true;
    if (!canAnimate() || (e.pointerType !== "mouse" && !drag.current)) return;
    const box = e.currentTarget.getBoundingClientRect(),
      p = pose.current;
    p.targetY = Math.max(-0.9, Math.min(0.9, ((e.clientX - box.left) / box.width - 0.5) * 1.8));
    p.targetX = Math.max(-0.3, Math.min(0.3, 0.5 - (e.clientY - box.top) / box.height));
    if (drag.current) {
      const seconds = Math.max(0.012, (e.timeStamp - drag.current.time) / 1000);
      drag.current = {
        startX: drag.current.startX,
        startY: drag.current.startY,
        x: e.clientX,
        time: e.timeStamp,
        speed: Math.max(-5, Math.min(5, (e.clientX - drag.current.x) / box.width / seconds)),
      };
    }
    redraw();
  }
  function cancelPress() {
    if (!drag.current) return;
    suppressClick.current = true;
    drag.current = null;
    host.current?.removeAttribute("data-pressed");
    settle();
  }
  useGestureCancel(cancelPress);

  function guardDrag(e: MouseEvent<HTMLElement>) {
    // A drag can end in click or middle-button auxclick. Cancel it before
    // navigation or the enclosing recommendation counts a deliberate view.
    if (e.button <= 1 && e.detail !== 0 && suppressClick.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  function flick() {
    if (!canAnimate()) return;
    pose.current.speedY = 3.5;
    pose.current.targetY = 0;
    if (!invalidate.current)
      host.current
        ?.querySelector(".printed-volume")
        ?.animate(
          [
            { transform: "perspective(700px) rotateY(-12deg)" },
            { transform: "perspective(700px) rotateY(8deg)" },
            { transform: "perspective(700px) rotateY(0)" },
          ],
          { duration: 340, easing: "ease-out" },
        );
    redraw();
  }
  const artwork = (
    <>
      <span className="printed-volume">
        {!ready && (
          <span className="cover-proof" aria-hidden="true">
            <Icon name="discover" />
          </span>
        )}
        <img
          key={displayOnly ? "display" : "texture"}
          ref={poster}
          onError={() => {
            // decode() handles initial failures. A decoded image can also fail later.
            if (!ready) return;
            setReady(false);
            if (displayOnly) onUnavailable?.(document.activeElement === host.current);
            else setDisplayOnly(true);
          }}
          style={ready ? undefined : { visibility: "hidden" }}
          className="key-visual-poster"
          crossOrigin={displayOnly ? undefined : "anonymous"}
          src={src}
          alt={alt}
          draggable={false}
        />
        {title && (
          <span aria-hidden="true" className="paper-band">
            <span className="cover-imprint">
              Cel<span>bound</span>
            </span>{" "}
            <span>{title}</span>
          </span>
        )}
      </span>
    </>
  );
  const opens = !!href || !!onOpen;
  if (!interactive && !opens) return <div className="key-visual">{artwork}</div>;
  const Control = href ? "a" : "button";
  return (
    <Control
      ref={(node: HTMLElement | null) => {
        host.current = node;
      }}
      href={href}
      draggable={false}
      type={href ? undefined : "button"}
      className="key-visual"
      aria-label={label}
      aria-haspopup={opensDialog ? "dialog" : undefined}
      onBlur={settle}
      onLostPointerCapture={(e) => {
        e.currentTarget.removeAttribute("data-pressed");
      }}
      onPointerDown={(e) => {
        // Touch can defer :active until the cover has already opened.
        if (e.pointerType === "touch") e.currentTarget.toggleAttribute("data-pressed", e.isPrimary);
        suppressClick.current = false;
        if (canAnimate() || opens) {
          drag.current = {
            startY: e.clientY,
            startX: e.clientX,
            x: e.clientX,
            time: e.timeStamp,
            speed: 0,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }
      }}
      onPointerMove={move}
      onPointerLeave={() => {
        if (!drag.current) settle();
      }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        const tap =
          !suppressClick.current &&
          Math.hypot(e.clientX - drag.current.startX, e.clientY - drag.current.startY) <= 6;
        suppressClick.current = !tap;
        pose.current.speedY = drag.current.speed;
        drag.current = null;
        if (tap && !opens) flick();
        else settle();
      }}
      onPointerCancel={cancelPress}
      onClickCapture={guardDrag}
      onAuxClickCapture={guardDrag}
      onClick={(e) => {
        if (onOpen && isNavigationClick(e)) {
          e.preventDefault();
          onOpen();
        } else if (!opens && e.detail === 0) flick();
      }}
      onKeyDown={(e) => {
        if (!canAnimate()) return;
        if (e.key === "Home") {
          settle();
          e.preventDefault();
        }
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          pose.current.targetY = e.key === "ArrowLeft" ? -0.72 : 0.72;
          redraw();
        }
      }}
    >
      {artwork}
    </Control>
  );
}
