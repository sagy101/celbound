import { deliveryOrigin } from "../../../integrations/real-debrid/delivery";

import { screenPath, checkScreenPolicy } from "../../../lib/cinema-screen";

export interface MediaScreen {
  mount: (stage: HTMLElement, url: string, invalidated: () => void) => HTMLVideoElement;
  signal: AbortSignal;
  check: () => void;
  remove: () => void;
}

// Verify the local deployment before issuing a link. A HEAD response cannot
// authenticate a later navigation, so keep the actual document through playback.
export async function openScreen(operation: AbortSignal): Promise<MediaScreen> {
  if (
    !window.isSecureContext ||
    !("credentialless" in window) ||
    typeof document.body.moveBefore !== "function" ||
    typeof HTMLVideoElement.prototype.requestVideoFrameCallback !== "function"
  )
    throw new Error("Unsupported player");
  const signal = AbortSignal.any([operation, AbortSignal.timeout(10000)]);
  await checkScreenPolicy(signal);
  signal.throwIfAborted();
  const frame = document.createElement("iframe");
  frame.className = "cinema-media";
  frame.hidden = true;
  frame.title = "Episode video";
  frame.tabIndex = -1;
  frame.sandbox.add("allow-same-origin");
  frame.referrerPolicy = "no-referrer";
  frame.src = screenPath;

  function remove() {
    operation.removeEventListener("abort", remove);
    frame.onload = null;
    frame.remove();
  }
  operation.addEventListener("abort", remove, { once: true });
  try {
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        reject(new Error("Screen cancelled"));
      };
      signal.addEventListener("abort", abort, { once: true });
      frame.onload = () => {
        signal.removeEventListener("abort", abort);
        resolve();
      };
      document.body.append(frame);
    });
    const screen = frame.contentDocument;
    if (
      !screen?.head ||
      screen.URL !== new URL(screenPath, location.origin).href ||
      screen.body.dataset.cinemaScreen !== "1"
    )
      throw new Error("Invalid screen");
    const replaced = new AbortController();
    const delivery = AbortSignal.any([operation, replaced.signal]);
    frame.onload = () => {
      replaced.abort();
    };
    const check = () => {
      delivery.throwIfAborted();
      if (!frame.isConnected || frame.contentDocument !== screen)
        throw new Error("Screen replaced");
    };
    check();
    return {
      signal: delivery,
      check,
      remove,
      mount(stage, url, invalidated) {
        check();
        // Moving a connected iframe preserves its document, unlike appendChild.
        stage.moveBefore(frame, stage.firstChild);
        check();
        frame.onload = invalidated;
        const policy = screen.createElement("meta");
        policy.httpEquiv = "Content-Security-Policy";
        policy.content = "media-src " + deliveryOrigin(url);
        screen.head.append(policy);
        const video = screen.createElement("video");
        video.playsInline = true;
        video.disablePictureInPicture = true;
        video.disableRemotePlayback = true;
        video.setAttribute("controlslist", "nodownload noremoteplayback");
        video.preload = "auto";
        screen.body.append(video);
        frame.hidden = false;
        return video;
      },
    };
  } catch (error) {
    remove();
    throw error;
  }
}
