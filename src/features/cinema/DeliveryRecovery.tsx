import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseButton } from "../../ui/primitives/button";

// Playback controls disappear after an uncertain write. Keep a safe, non-watch
// destination from the same directory, guide row, queue card or show header.
export function recoveryTarget(trigger: HTMLElement) {
  const directory = trigger.closest<HTMLDialogElement>("dialog.watch-listings[open]");
  const anchor = directory
    ? directory.querySelector<HTMLElement>('header button[aria-label="Close"]')
    : trigger.closest("li,article,header")?.querySelector<HTMLElement>("h4, h3 a, h2");
  return { directory, anchor };
}

export type Recovery = ReturnType<typeof recoveryTarget> & { warn: boolean };

export function activeDirectory(directory: HTMLDialogElement | null) {
  return directory?.isConnected && directory.open ? directory : null;
}

// A modal makes page-level Undo inert. Follow the open directory even if the
// player closed normally or the first receipt arrived after it closed.
function noticeHost() {
  return document.querySelector<HTMLDialogElement>("dialog.watch-listings[open]");
}

function observeHost(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ["open"] });
  return () => {
    observer.disconnect();
  };
}

export function DeliveryRecovery({
  children,
  recovery,
  onDone,
}: {
  children: ReactNode;
  recovery: Recovery | null;
  onDone: (result: "locked") => void;
}) {
  const dismiss = useRef<HTMLButtonElement>(null);
  const directory = useSyncExternalStore(observeHost, noticeHost, () => null);
  useLayoutEffect(() => {
    if (recovery && !recovery.warn) {
      recovery.anchor?.focus({ preventScroll: true });
      onDone("locked");
      return;
    }
    dismiss.current?.focus({ preventScroll: true });
  }, [recovery, directory, onDone]);
  useLayoutEffect(() => {
    const owner = recovery?.directory;
    if (!owner) return;
    const closed = () => {
      onDone("locked");
    };
    owner.addEventListener("close", closed);
    return () => {
      owner.removeEventListener("close", closed);
    };
  }, [recovery, onDone]);
  const notices = (
    <div className="cinema-notices">
      {children}
      {recovery?.warn && (
        <div role="alert" className="cinema-receipt">
          A link or transfer may already exist. Check your Real-Debrid account before reconnecting.
          <CloseButton
            label="Dismiss"
            ref={dismiss}
            onClick={() => {
              recovery.anchor?.focus({ preventScroll: true });
              onDone("locked");
            }}
          />
        </div>
      )}
    </div>
  );
  return directory ? createPortal(notices, directory) : notices;
}
