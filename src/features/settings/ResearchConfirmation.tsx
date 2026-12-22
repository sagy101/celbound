import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../ui/primitives/button";
import type { ResearchChange } from "../research/model";

export function utc(at: number) {
  return new Date(at).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

export const shortcutNotice =
  "Shortcut diagnostics save the series ID, season and episode when known, link type, matching clues and fallback reason for each lookup. They never save site names, addresses or clicks.";

export const tasteNotice =
  "Provider details can include a snapshot of the taste profile behind current rankings, including weights, traits and dates of activity from before you opted in. Restarting after deletion can include them again because your library and preferences stay. We never count past events as new activity.";

export function ResearchConfirmation({
  change,
  reviewPending,
  close,
  confirm,
}: {
  change: ResearchChange;
  reviewPending: boolean;
  close: () => void;
  confirm: (next: ResearchChange) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const [now] = useState(Date.now);
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    // Native focus on Cancel can scroll a long disclosure past its beginning.
    if (el?.scrollTop && title.current) {
      el.scrollTop = 0;
      title.current.tabIndex = -1;
      title.current.focus({ preventScroll: true });
    }
    return () => el?.close();
  }, []);
  const enable = change.action === "shortcuts" && change.shortcutDiagnostics;
  const label = {
    shortcuts: enable ? "Turn on" : "Turn off",
    start: "Start collecting",
    stop: "Stop collecting",
    delete: "Confirm deletion",
  }[change.action];
  return (
    <dialog
      ref={dialog}
      className="discard-settings"
      aria-labelledby={id}
      aria-describedby={
        change.action === "start" && change.providers
          ? id + "-detail " + id + "-taste"
          : id + "-detail"
      }
      onCancel={(event) => {
        event.stopPropagation();
        event.preventDefault();
        close();
      }}
    >
      <h3 ref={title} id={id}>
        {change.action === "delete"
          ? "Delete research data?"
          : change.action === "shortcuts"
            ? label + " shortcut diagnostics?"
            : label + "?"}
      </h3>
      <p id={id + "-detail"}>
        {change.action === "start" && (
          <>
            Save this library’s activity and seasonal picks for {change.days} days, including the
            category and page shown.
            {change.archive && " Include archive picks."}
            {change.interactions && " Include navigation and media."}
            {change.shortcutDiagnostics && " " + shortcutNotice}
            {change.providers &&
              " Save available original titles, synopses, scores and vote counts, premiere dates, art styles, studio and writing credits on this server with no extra requests."}{" "}
            Expiry around {utc(now + change.days * 86400000)}. Stop or delete anytime.
          </>
        )}
        {change.action === "shortcuts" && (
          <>
            {enable
              ? shortcutNotice
              : "Stop saving shortcut matches. Saved records keep their original expiry dates."}{" "}
            Other research choices and the collection period stay the same.
          </>
        )}
        {change.action === "stop" && (
          <>
            Stop all research on every device. Saved events keep their original expiry dates. You
            can delete them separately.
          </>
        )}
        {change.action === "delete" && (
          <>
            Stop collecting and permanently delete all research records from this server. Your
            library and votes stay. Backups and separate exports have their own lifetimes.
          </>
        )}
      </p>
      {change.action === "start" && change.providers && <p id={id + "-taste"}>{tasteNotice}</p>}
      <Button type="button" onClick={close}>
        Cancel
      </Button>
      {enable && reviewPending && (
        <Button
          type="button"
          onClick={() => {
            confirm({ ...change, shortcutDiagnostics: false });
          }}
        >
          Keep off
        </Button>
      )}
      <Button
        type="button"
        onClick={() => {
          confirm(change);
        }}
      >
        {label}
      </Button>
    </dialog>
  );
}
