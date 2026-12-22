import { useEffect, useState } from "react";
import { Button } from "../../ui/primitives/button";
import {
  feedbackSelection,
  feedbackSummary,
  feedbackPreview,
  feedbackRisk,
  feedbackVersion,
  type FeedbackDraft,
} from "./feedback";
import { verifyFeedbackIncident } from "./feedback-commands";
import { IncidentChoice, type Selection } from "./IncidentChoice";
import { generation, onResearchChange } from "./visit";
import { ReportReview } from "./ReportReview";

const labels = {
  general: "Feature idea or general comment",
  shortcut: "Incorrect custom episode link",
  listing: "Missing regional listing",
  recommendation: "Unexpected recommendation",
  progress: "Missing progress or Undo",
};
const fields = {
  expected: "Expected result",
  actual: "Actual result",
  comment: "Comment (optional)",
};

function MessageFields({
  draft,
  update,
}: {
  draft: FeedbackDraft;
  update: (value: FeedbackDraft) => void;
}) {
  const risk = feedbackRisk(draft);
  return (
    <>
      <label>
        Issue type
        <select
          autoFocus
          value={draft.issue}
          onChange={(e) => {
            const { issue } = feedbackSelection.parse({ issue: e.target.value });
            update({ ...draft, issue });
          }}
        >
          {Object.entries(labels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {(["expected", "actual", "comment"] as const).map((key) => (
        <label key={key}>
          {fields[key]}
          <textarea
            required={key !== "comment"}
            maxLength={key === "comment" ? 1000 : 500}
            rows={2}
            value={draft[key]}
            onChange={(e) => {
              update({ ...draft, [key]: e.target.value });
            }}
          />
        </label>
      ))}
      {risk === "credential" && <p role="alert">Remove possible credentials before you preview.</p>}
      {risk === "sensitive" && (
        <p role="status">
          Check for links or contact details. Remove personal details before sharing.
        </p>
      )}
    </>
  );
}

const publicIssue = (
  <p className="report-public">
    For text only,{" "}
    <a
      href="https://github.com/sagy101/celbound/issues/new"
      target="_blank"
      rel="noopener noreferrer"
    >
      open a public GitHub issue
    </a>
    . Anyone can see your GitHub name and post. Keep report files and diagnostics private.
  </p>
);

export function FeedbackForm({ close }: { close: () => void }) {
  const [draft, setDraft] = useState<FeedbackDraft>({
    issue: "general",
    expected: "",
    actual: "",
    comment: "",
  });
  const [selected, select] = useState<Selection>(null);
  const [version, setVersion] = useState(false);
  const [json, setJson] = useState<string | null>(null);
  const [status, setStatus] = useState<"editing" | "checking" | "error" | "changed">("editing");
  const incident = selected === "choose" ? null : selected;
  const verify = incident
    ? () => verifyFeedbackIncident({ data: { issue: draft.issue, incident } })
    : undefined;

  function removeDiagnostics() {
    select(null);
    setStatus("changed");
  }

  useEffect(() => {
    if (draft.issue !== "general" && !json) return onResearchChange(removeDiagnostics);
  }, [draft.issue, json]);

  async function review() {
    const before = generation;
    setStatus("checking");
    try {
      if (verify && (!(await verify()) || before !== generation)) {
        removeDiagnostics();
        return;
      }
      setJson(feedbackPreview(draft, incident, version));
      setStatus("editing");
    } catch {
      setStatus("error");
    }
  }

  if (json)
    return (
      <ReportReview
        name="feedback"
        json={json}
        verify={verify}
        close={close}
        edit={() => {
          select(null);
          setJson(null);
        }}
      >
        <strong>{labels[draft.issue]}</strong>
        <p>
          {incident
            ? feedbackSummary(incident.diagnostics) + " Diagnostics exclude names, links and times."
            : "No diagnostics included."}
          {version && feedbackVersion && " Includes " + feedbackVersion + "."}
        </p>
        <p>Your words can identify you. Check the exact data before sharing.</p>
      </ReportReview>
    );

  const blocked =
    status === "checking" ||
    selected === "choose" ||
    !draft.actual.trim() ||
    !draft.expected.trim() ||
    feedbackRisk(draft) === "credential";
  return (
    <form
      className="report-flow"
      autoComplete="off"
      spellCheck={false}
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked) void review();
      }}
    >
      <p>Your draft stays in this tab. Leave out passwords, private links and personal details.</p>
      <fieldset disabled={status === "checking"}>
        <MessageFields
          draft={draft}
          update={(next) => {
            if (next.issue !== draft.issue) {
              select(null);
              setStatus("editing");
            }
            setDraft(next);
          }}
        />
        {draft.issue !== "general" && status !== "changed" && (
          <IncidentChoice
            key={draft.issue}
            issue={draft.issue}
            selected={selected}
            select={select}
          />
        )}
        {feedbackVersion && (
          <div className="research-choices">
            <label>
              <input
                type="checkbox"
                checked={version}
                onChange={(e) => {
                  setVersion(e.target.checked);
                }}
              />
              Include app version {feedbackVersion}
            </label>
          </div>
        )}
      </fieldset>
      {status === "error" && (
        <p role="alert">Couldn’t check this report. Try again or leave diagnostics off.</p>
      )}
      {status === "changed" && <p role="alert">Your research changed. Diagnostics were removed.</p>}
      <div className="report-actions">
        <Button type="submit" disabled={blocked}>
          {status === "checking" ? "Checking…" : "Preview feedback"}
        </Button>
        <Button type="button" onClick={close}>
          Cancel
        </Button>
      </div>
      {publicIssue}
    </form>
  );
}
