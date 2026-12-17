import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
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
  const directory = recovery?.directory ?? receiptHost;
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
              if (directory?.open) setReceiptHost(directory);
              recovery.anchor?.focus({ preventScroll: true });
              onDone("locked");
            }}
          />
        </div>
      )}
    </div>
  );
  return directory?.open ? createPortal(notices, directory) : notices;
}
