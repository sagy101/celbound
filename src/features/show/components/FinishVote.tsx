import { previousServer } from "../previous-server";
import { ReloadButton } from "../../../ui/primitives/button";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { exposed } from "../../../ui/focus-visible";
import type { FinishChoice, FinishVote, VoteResult } from "../types";
import { useVoteMotion } from "./vote-motion";
import "./finish-vote.css";

export interface Ballot {
  vote: FinishVote;
  save: (choice: FinishChoice, expected: number) => Promise<VoteResult>;
}

const options = [
  { choice: "up", label: "More like this" },
  { choice: "down", label: "Less like this" },
] as const;

type Thumb = NonNullable<FinishChoice>;

type Notice =
  | { kind: "idle" | "conflict" | "reload" }
  | { kind: "pending"; choice: FinishChoice; source: Thumb }
  | { kind: "saved"; previous: FinishChoice; expected: number }
  | { kind: "error"; choice: FinishChoice; source: Thumb; expected: number };

function feedback(notice: Notice, choice: FinishChoice) {
  switch (notice.kind) {
    case "pending":
      return notice.choice ? "Saving vote…" : "Clearing vote…";
    case "saved":
      return choice ? "Vote saved for Discover" : "Vote cleared";
    case "conflict":
      return "Vote changed in another tab. Showing the latest choice.";
    case "reload":
      return "Vote not saved. Reload and try again.";
    case "error":
      return "Couldn’t save your vote.";
    case "idle":
      return choice ? "Your vote shapes Discover" : "Optional · Tune Discover";
  }
}

// Keep voting independent of watch feedback so the final episode's Undo stays available.
export function FinishVoteStrip({ vote, save, blocked }: Ballot & { blocked: boolean }) {
  const [saved, setSaved] = useState(vote);
  const [attempt, setAttempt] = useState<Notice>({ kind: "idle" });
  const busy = useRef(false);
  const cueId = useId();
  const current = vote.revision > saved.revision ? vote : saved;
  // A newer revision supersedes both a retry and an earlier local confirmation.
  const notice: Notice =
    "expected" in attempt && attempt.expected !== current.revision ? { kind: "conflict" } : attempt;
  const pending = notice.kind === "pending";
  const guide =
    (notice.kind === "idle" || notice.kind === "saved") && !blocked ? current.choice : null;
  const actions = useVoteMotion(notice.kind === "saved" ? notice : null);

  // A wrapped reply can push the focused command under the chapter tabs.
  // Use the guide's scroll margins only if the reader stayed on that command.
  const origin = useRef<{ button: HTMLButtonElement; scrollY: number } | null>(null);
  useLayoutEffect(() => {
    if (attempt.kind === "pending") return;
    const start = origin.current;
    origin.current = null;
    if (
      start &&
      document.visibilityState === "visible" &&
      document.activeElement === start.button &&
      window.scrollY === start.scrollY &&
      !exposed(start.button)
    )
      start.button.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [attempt]);

  async function submit(button: HTMLButtonElement, choice: FinishChoice, source: Thumb) {
    if (busy.current || blocked || choice === current.choice) return;
    busy.current = true;
    if (button.matches(":focus-visible")) origin.current = { button, scrollY: window.scrollY };
    setAttempt({ kind: "pending", choice, source });
    try {
      const result = await save(choice, current.revision);
      setSaved(result.vote);
      setAttempt(
        result.conflict
          ? { kind: "conflict" }
          : { kind: "saved", previous: current.choice, expected: result.vote.revision },
      );
    } catch (error) {
      setAttempt(
        error instanceof Error && previousServer(error, "addedAt")
          ? { kind: "reload" }
          : { kind: "error", choice, source, expected: current.revision },
      );
    } finally {
      busy.current = false;
    }
  }

  return (
    <div
      className="show-finish"
      role="group"
      tabIndex={-1}
      aria-label="Rate this series"
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.repeat) event.preventDefault();
      }}
    >
      <div className="show-finish-prompt">
        <strong>How was it?</strong>
        <span
          className={guide ? "vote-announcement" : undefined}
          role={notice.kind === "error" || notice.kind === "reload" ? "alert" : "status"}
        >
          {feedback(notice, current.choice)}
        </span>
        {guide && <span id={cueId}>Press again to clear</span>}
      </div>
      <div ref={actions} className="show-finish-actions" aria-busy={pending}>
        {options.map(({ choice, label }) => (
          <button
            key={choice}
            aria-label={label}
            type="button"
            aria-pressed={choice === current.choice}
            aria-describedby={guide === choice ? cueId : undefined}
            aria-disabled={blocked || pending}
            aria-busy={pending && notice.source === choice}
            data-choice={choice}
            onClick={(event) => {
              void submit(event.currentTarget, choice === current.choice ? null : choice, choice);
            }}
          >
            <span className="vote-stamp">
              <svg
                aria-hidden="true"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              >
                <path
                  transform={choice === "down" ? "rotate(180 12 12)" : undefined}
                  d="M2 10h4v11H2zm4 1 4-5 1-4c3 0 4 2 3 7h6q2 0 2 2l-2 8q-.5 2-3 2h-7l-4-1"
                />
              </svg>
            </span>
          </button>
        ))}
      </div>
      {notice.kind === "reload" ? (
        <ReloadButton className="show-finish-link" />
      ) : notice.kind === "error" ? (
        <button
          className="show-finish-link"
          type="button"
          disabled={blocked}
          onClick={(event) => {
            // Retry disappears on submit. Keep keyboard focus on the
            // original thumb so the result cannot steal it back after Tab.
            const { source } = notice;
            const thumb = actions.current?.querySelector<HTMLButtonElement>(
              source === "up" ? '[data-choice="up"]' : '[data-choice="down"]',
            );
            if (!thumb) return;
            if (event.detail === 0) thumb.focus({ preventScroll: true });
            void submit(thumb, notice.choice, source);
          }}
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}
