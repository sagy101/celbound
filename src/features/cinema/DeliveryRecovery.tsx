import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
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

// Navigation can detach a modal without closing it. React keeps portals in
// detached nodes, so move the notices back to the page while Undo is live.
function useNoticeHost(directory: HTMLDialogElement | null) {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!activeDirectory(directory)) return () => undefined;
      const observer = new MutationObserver(notify);
      observer.observe(document.body, { childList: true, subtree: true });
      return () => {
        observer.disconnect();
      };
    },
    [directory],
  );
  return useSyncExternalStore(
    subscribe,
    () => activeDirectory(directory),
    () => null,
  );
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
  // After Dismiss, keep any outstanding Undo inside the modal until it closes.
  const [receiptHost, setReceiptHost] = useState<HTMLDialogElement | null>(null);
  const directory = useNoticeHost(recovery?.directory ?? receiptHost);
  useLayoutEffect(() => {
    if (recovery && !recovery.warn) {
      recovery.anchor?.focus({ preventScroll: true });
      onDone("locked");
      return;
    }
    dismiss.current?.focus({ preventScroll: true });
    const closed = () => {
      setReceiptHost(null);
      if (recovery) onDone("locked");
    };
    directory?.addEventListener("close", closed);
    return () => {
      directory?.removeEventListener("close", closed);
    };
  }, [recovery, directory, onDone]);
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
              if (directory) setReceiptHost(directory);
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
