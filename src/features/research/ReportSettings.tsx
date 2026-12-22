import { useId, useLayoutEffect, useRef, useState } from "react";
import { configuredInbox } from "../../integrations/send-report";
import { Button } from "../../ui/primitives/button";
import { Icon } from "../../ui/primitives/icon";
import { FeedbackForm } from "./FeedbackForm";
import { ResearchSummary } from "./ResearchSummary";
import "./reports.css";

type Mode = "feedback" | "summary";

function ReportDialog({ mode, close }: { mode: Mode; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="settings-sheet report-dialog"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <header>
        <h2 id={title}>{mode === "feedback" ? "Feedback" : "Research summary"}</h2>
        <button type="button" aria-label="Close report" onClick={close}>
          <Icon name="close" />
        </button>
      </header>
      <div className="settings-page">
        {mode === "feedback" ? <FeedbackForm close={close} /> : <ResearchSummary close={close} />}
      </div>
    </dialog>
  );
}

export function ReportSettings() {
  const origin = configuredInbox();
  const [mode, setMode] = useState<Mode | null>(null);
  return (
    <div className="viewing-settings report-settings">
      <h3>{origin ? "Reports" : "Local reports"}</h3>
      <p>
        {origin
          ? `Review and download a file, or choose to send it to ${new URL(origin).hostname}. Nothing is sent automatically.`
          : "Review and download a file. Nothing goes to the maintainer."}
      </p>
      <Button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setMode("feedback");
        }}
      >
        <Icon name="addVolume" /> Prepare feedback <Icon name="next" />
      </Button>
      <Button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setMode("summary");
        }}
      >
        <Icon name="book" /> Preview research summary <Icon name="next" />
      </Button>
      {mode && (
        <ReportDialog
          mode={mode}
          close={() => {
            setMode(null);
          }}
        />
      )}
    </div>
  );
}
