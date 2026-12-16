import "./watch-feedback.css";
import { undoWindowMs, undoNotice } from "../undo-message";
import { useReceiptExpiry } from "./use-receipt-expiry";
import type { EpisodeReceipt } from "../tracking";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { canAnimate } from "../../../ui/effects/motion-policy";
import { Icon } from "../../../ui/primitives/icon";
import { Button, CloseButton, ReloadButton } from "../../../ui/primitives/button";

export interface UndoFocus {
  id: string;
  restored: boolean;
}

type Pending = { kind: "episode"; episodeId: number; watched: boolean } | { kind: "other" };
type Result = { onKeyboardReturn?: () => void } & (
  | {
      kind: "saved";
      message: string;
      restored?: boolean;
      restores?: number;
      markedWatched?: boolean;
      refresh?: Promise<void> | undefined;
      milestone?: EpisodeReceipt["milestone"];
      undo?: (keyboard: boolean) => void;
    }
  | {
      kind: "error";
      message: string;
      retry?: (keyboard: boolean) => void;
      undo?: true;
      reload?: true;
    }
);
type Notice = { title?: string; deadline?: number } & (
  { kind: "saving"; started: number; message: string; action: Pending } | Result
);
type Dismiss = (key: string, notice: Notice) => void;

function VolumeStamp({ completed }: { completed: boolean }) {
  return (
    <span aria-hidden="true" className={completed ? "volume-closed" : undefined}>
      <svg
        width="34"
        height="40"
        viewBox="0 0 34 40"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        fill="var(--paper)"
      >
        <path d="M28 2H7a5 5 0 0 0-5 5v25a5 5 0 0 0 5 5h21Z" fill="currentColor" />
        <path d="M30 28H8a4 4 0 0 0 0 8h22q-3-4 0-8Z" />
        <path d="M9 32h16" strokeWidth="1" />
        <path
          d="M31 2H8a5 5 0 0 0-5 5v25a5 5 0 0 1 5-5h23Z"
          fill={completed ? "var(--canary)" : "var(--cyan)"}
        />
        <path d="M8 3v23" />
        {completed ? (
          <path d="m13 14 5 5 8-10" fill="none" strokeWidth="3" />
        ) : (
          <path className="volume-ribbon" d="M13 2v30l7-6 7 6V2Z" fill="var(--pink)" />
        )}
      </svg>
    </span>
  );
}

function NoticeRow({
  target,
  notice,
  dismiss,
  identify,
  position,
}: {
  identify: boolean;
  target: string;
  notice: Notice;
  dismiss: Dismiss;
  position: string | undefined;
}) {
  const row = useRef<HTMLDivElement>(null);
  const caption = useId();
  function returnFromCommand(event: MouseEvent<HTMLButtonElement>) {
    if (
      notice.kind !== "saving" &&
      event.detail === 0 &&
      event.currentTarget === document.activeElement
    )
      notice.onKeyboardReturn?.();
  }
  useLayoutEffect(() => {
    // Show the changed receipt from its first line. Leave the shelf and any
    // other receipt the reader is using in place.
    const current = row.current;
    const stack = current?.parentElement;
    if (!current || !stack || stack.scrollHeight <= stack.clientHeight) return;
    if (stack.contains(document.activeElement) && !current.contains(document.activeElement)) return;
    const top = current.offsetTop - parseFloat(getComputedStyle(stack).paddingTop);
    stack.scrollTo({ top, behavior: canAnimate() ? "smooth" : "instant" });
  }, [notice]);
  const { expired, available } = useReceiptExpiry(row, notice, target, dismiss);
  const expiredMessage = undoNotice({ restored: 0, skipped: 0 }).message;
  const undo = notice.kind === "saved" && !expired ? notice.undo : undefined;
  const milestone =
    notice.kind === "saved" && notice.markedWatched && undo ? notice.milestone : null;
  const label =
    (identify || milestone) && notice.title
      ? notice.title + " · " + notice.message
      : notice.message;
  return (
    <div
      ref={row}
      data-receipt={position}
      className={notice.kind === "saving" ? "show-working" : undefined}
      role="group"
      aria-label={label}
    >
      {notice.kind === "saving" && <i aria-hidden="true" />}
      {/* Keep Undo first in the tab order when a long caption scrolls. */}
      {undo && (
        <Button
          className="watch-undo"
          data-watch-target={target}
          aria-describedby={caption}
          type="button"
          onClick={(event) => {
            if (available()) undo(event.detail === 0);
          }}
        >
          Undo <kbd aria-hidden="true">G Z</kbd>
        </Button>
      )}
      <span id={caption} role={notice.kind === "error" ? "alert" : "status"}>
        {milestone ? (
          <span className="watch-milestone">
            <VolumeStamp completed={milestone === "completed"} />
            <span>
              <strong>{milestone === "completed" ? "Series completed" : "Caught up"}</strong>{" "}
              <span className="watch-caption">{label}</span>
            </span>
          </span>
        ) : (
          <>
            {notice.kind === "saved" && notice.markedWatched && <Icon name="check" />}
            {expired && <span>{expiredMessage} </span>}
            {label}
          </>
        )}
      </span>
      {notice.kind === "error" && notice.reload && <ReloadButton className="notice-reload" />}
      {notice.kind === "error" && notice.retry && !expired && (
        <button
          ref={(button) => {
            if (button && notice.undo && document.activeElement === document.body) button.focus();
          }}
          className="paper-button"
          onClick={(event) => {
            if (!available()) return;
            returnFromCommand(event);
            notice.retry?.(event.detail === 0);
          }}
        >
          {notice.undo ? "Retry undo" : "Retry"}
        </button>
      )}
      {notice.kind !== "saving" && !undo && (
        <CloseButton
          label="Dismiss"
          onClick={(event) => {
            returnFromCommand(event);
            dismiss(target, notice);
          }}
        />
      )}
    </div>
  );
}

// Reserve the actual wrapped height for other action notices, including after a font or viewport change.
function reserveWatchSpace(stack: HTMLDivElement | null) {
  if (!stack) return;
  const host = stack.closest("main");
  if (!host) return;
  // A sticky Undo can be visible while its caption is clipped. Reveal the row on
  // keyboard entry and rewrap, but preserve the reader’s scroll on height changes.
  const reveal = (caption: boolean) => {
    const undo = stack.querySelector(".watch-undo:focus-visible");
    if (!undo?.parentElement) return;
    const row = undo.parentElement;
    const target = caption && row.offsetHeight <= stack.clientHeight ? row : undo;
    const box = target.getBoundingClientRect();
    const bounds = stack.getBoundingClientRect();
    if (box.top < bounds.top || box.bottom > bounds.bottom)
      target.scrollIntoView({ block: target === undo ? "nearest" : "center", behavior: "instant" });
  };
  const onFocus = () => {
    reveal(true);
  };
  stack.addEventListener("focusin", onFocus);
  let width = stack.clientWidth;
  const measure = () => {
    host.style.setProperty("--watch-stack-height", String(stack.offsetHeight) + "px");
    const next = stack.clientWidth;
    reveal(next !== width);
    width = next;
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(stack);
  return () => {
    observer.disconnect();
    stack.removeEventListener("focusin", onFocus);
    host.style.removeProperty("--watch-stack-height");
  };
}

const loading = { kind: "refresh" } as const;
// Keep recent restores independent of the next mark on any one series.
const restoreSummary = "undo-summary";
function useFeedback(chapter?: string) {
  // A receipt can outlive its source page. Only the currently mounted queue
  // may resolve its keyboard destination, even after navigating away and back.
  const queueReturn = useRef<((target: string, undo?: UndoFocus) => void) | null>(null);
  const [notices, setNotices] = useState(new Map<string, Notice>());
  // Keep the stale controls inactive independently of the receipt and Undo retries.
  const [refreshing, setRefreshing] = useState<ReadonlyMap<string, Promise<void> | "failed">>(
    new Map(),
  );
  const failed = Array.from(refreshing.values()).includes("failed");
  const [previous, setPrevious] = useState(chapter);
  if (previous !== chapter) {
    setPrevious(chapter);
    if (failed) setRefreshing(new Map([...refreshing].filter(([, state]) => state !== "failed")));
    // Leave completed confirmations behind. Carry Undo, conflicts and unfinished work forward.
    if (notices.size)
      setNotices(new Map([...notices].filter(([, row]) => row.kind !== "saved" || !row.restored)));
  }
  // Block duplicate submissions synchronously, including callbacks retained after navigation.
  const active = useRef(new Set<string>());
  function begin(target: string, message: string, action: Pending, title?: string) {
    if (active.current.has(target)) return false;
    active.current.add(target);
    const started = Date.now();
    setNotices((rows) => {
      const deadline = rows.get(target)?.deadline;
      return new Map(rows).set(target, {
        kind: "saving",
        message,
        action,
        started,
        ...(deadline ? { deadline } : {}),
        ...(title ? { title } : {}),
      });
    });
    return true;
  }
  function settle(target: string, refresh?: Promise<void>, rejected = false) {
    setRefreshing((current) => {
      if (!current.has(target) || (refresh && current.get(target) !== refresh)) return current;
      const next = new Map(current);
      if (rejected) next.set(target, "failed");
      else next.delete(target);
      return next;
    });
  }
  function finish(target: string, result: Result) {
    if (result.kind === "saved" && result.refresh) {
      const refresh = result.refresh;
      setRefreshing((current) => new Map(current).set(target, refresh));
      // A rejected invalidation can leave the old chapter mounted. Keep Undo
      // available and offer a fresh read without repeating the successful write.
      void refresh.then(
        () => {
          settle(target, refresh);
        },
        () => {
          settle(target, refresh, true);
        },
      );
    } else if (result.kind === "saved" && result.restored) settle(target);
    active.current.delete(target);
    const received = Date.now();
    setNotices((rows) => {
      const pending = rows.get(target);
      const title = pending?.title;
      const next = new Map(rows);
      // Keep the first Dismiss button stable. Never combine a named receipt,
      // conflict or a watch change that the reader can still undo.
      if (result.kind === "saved" && result.restored && !result.undo && !title) {
        const previous = rows.get(restoreSummary);
        const restores = 1 + (previous?.kind === "saved" ? (previous.restores ?? 0) : 0);
        const message = restores === 1 ? result.message : String(restores) + " changes undone";
        next.delete(target);
        return next.set(restoreSummary, { ...result, restores, message });
      }
      // A new mark gets its own window. Retrying a restore uses the same token.
      const started = pending?.kind === "saving" ? pending.started : received;
      const deadline = result.kind === "saved" ? started + undoWindowMs : pending?.deadline;
      return next.set(target, {
        ...result,
        ...(title ? { title } : {}),
        ...(result.undo && deadline ? { deadline } : {}),
      });
    });
  }
  const dismiss = useCallback<Dismiss>((key, notice) => {
    setNotices((rows) => {
      if (rows.get(key) !== notice) return rows;
      const next = new Map(rows);
      next.delete(key);
      return next;
    });
  }, []);
  function pending(target: string) {
    const notice = notices.get(target);
    if (notice?.kind === "saving") return notice.action;
    return refreshing.has(target) ? loading : null;
  }
  const feedback = (notices.size > 0 || failed) && (
    <div
      ref={reserveWatchSpace}
      className="undo-toast"
      style={{
        flexDirection: "column",
        alignItems: "stretch",
        maxHeight: "var(--watch-stack-limit, 40svh)",
        overflowY: "auto",
      }}
    >
      {Array.from(notices, ([target, notice], index) => (
        <NoticeRow
          key={target}
          position={notices.size > 1 ? String(index + 1) + "/" + String(notices.size) : undefined}
          identify={
            notices.size > 1 ||
            (chapter !== undefined &&
              chapter !== target &&
              notice.kind === "saved" &&
              !!notice.undo)
          }
          target={target}
          notice={notice}
          dismiss={dismiss}
        />
      ))}
      {failed && (
        <div role="group" data-receipt="">
          <span role="alert">Progress saved. Reload to update this page.</span>
          <ReloadButton />
        </div>
      )}
    </div>
  );
  return { feedback, begin, finish, pending, queueReturn };
}

const Publisher = createContext<ReturnType<typeof useFeedback> | null>(null);

// The five-second clock belongs to the signed-in shell, including saves still in flight.
export function WatchFeedback({ children, chapter }: { children: ReactNode; chapter?: string }) {
  const store = useFeedback(chapter);
  return (
    <Publisher value={store}>
      {children}
      {store.feedback}
    </Publisher>
  );
}

export function useWatchFeedback() {
  const store = useContext(Publisher);
  const local = useFeedback();
  return store ? { ...store, feedback: null } : local;
}
