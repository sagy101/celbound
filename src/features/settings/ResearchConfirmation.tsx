import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../ui/primitives/button";
import type { ResearchChange } from "../research/model";

export function utc(at: number) {
  return new Date(at).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

export const cinemaNotice =
  "Save everyone’s Cinema playback on this server by show and episode IDs, including times, positions, duration, pauses, resumes, seeks, stops, stalls, repeat plays, completion evidence and language choices.";

export const cinemaSearchNotice =
  "For each Cinema search on this server, save the show and episode IDs, season and episode number, lookup type, outcome and result counts. For up to five unnamed results in provider order, save whether each was accepted or rejected, any rejection reason, file container and resolution category. For up to three playback options, save readiness, reported seeder counts when available and which option you picked. Global cache status is unknown. Exclude search text, filenames, links, hashes and credentials.";

export const tasteNotice =
  "Provider details can include a snapshot of the taste profile behind current rankings, including weights, traits and dates of activity from before you opted in. Restarting after deletion can include them again because your library and preferences stay. We never count past events as new activity.";

export function ResearchConfirmation({
  change,
  close,
  confirm,
}: {
  change: ResearchChange;
  close: () => void;
  confirm: () => void;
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
  const descriptions = [id + "-detail"];
  if (change.action === "start") {
    if (change.cinema) descriptions.push(id + "-cinema");
    if (change.cinemaSearch) descriptions.push(id + "-search");
    if (change.providers) descriptions.push(id + "-taste");
  }
  const label = {
    start: "Start collecting",
    stop: "Stop collecting",
    delete: "Confirm deletion",
  }[change.action];
  return (
    <dialog
      ref={dialog}
      className="discard-settings"
      aria-labelledby={id}
      aria-describedby={descriptions.join(" ")}
      onCancel={(event) => {
        event.stopPropagation();
        event.preventDefault();
        close();
      }}
    >
      <h3 ref={title} id={id}>
        {change.action === "delete" ? "Delete research data?" : label + "?"}
      </h3>
      <p id={id + "-detail"}>
        {change.action === "start" && (
          <>
            Save this library’s activity and seasonal picks for {change.days} days.
            {change.archive && " Include archive picks."}
            {change.interactions && " Include navigation and media."}
            {change.providers &&
              " Save available original titles, synopses, scores and vote counts on this server with no extra requests."}{" "}
            Expiry around {utc(now + change.days * 86400000)}. Stop or delete anytime.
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
      {change.action === "start" && change.cinema && <p id={id + "-cinema"}>{cinemaNotice}</p>}
      {change.action === "start" && change.cinemaSearch && (
        <p id={id + "-search"}>{cinemaSearchNotice}</p>
      )}
      {change.action === "start" && change.providers && <p id={id + "-taste"}>{tasteNotice}</p>}
      <Button type="button" onClick={close}>
        Cancel
      </Button>
      <Button type="button" onClick={confirm}>
        {label}
      </Button>
    </dialog>
  );
}
