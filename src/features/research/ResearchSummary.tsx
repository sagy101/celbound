import { useLayoutEffect, useState } from "react";
import { Button } from "../../ui/primitives/button";
import { previewContribution, downloadContribution } from "./contribution";
import { ReportReview } from "./ReportReview";
import { onResearchChange } from "./visit";

const messages = {
  inactive: "Research is off or has expired. There’s no summary to download.",
  incomplete: "Gaps in collection prevent a reliable summary.",
  early: "The summary needs 60 days of active research.",
  "too-few": "No group has enough series to report. Groups under 10 stay hidden.",
  error: "Couldn’t load your summary. Check your connection and try again.",
  pending: "Checking eligible research…",
  changed: "Research data or permission changed. Start a new preview.",
};

export function ResearchSummary({ close }: { close: () => void }) {
  const [preview, setPreview] = useState<
    Awaited<ReturnType<typeof previewContribution>> | "pending" | "error" | "changed"
  >("pending");
  // Once mounted, ReportReview handles consent changes without losing a delivery reference.
  const pending = preview === "pending";
  useLayoutEffect(() => {
    if (!pending) return;
    let active = true;
    const unsubscribe = onResearchChange(() => {
      active = false;
      setPreview("changed");
    });
    void previewContribution().then(
      (result) => {
        if (active) setPreview(result);
      },
      () => {
        if (active) setPreview("error");
      },
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [pending]);
  if (typeof preview === "string")
    return (
      <div className="report-flow">
        <p role={preview === "error" || preview === "changed" ? "alert" : "status"}>
          {messages[preview]}
        </p>
        <Button type="button" onClick={close}>
          Cancel
        </Button>
      </div>
    );
  return (
    <ReportReview
      name="summary"
      json={preview.json}
      close={close}
      verify={async () => (await downloadContribution({ data: preview })) === preview.json}
    >
      <p>
        Each range counts distinct series in your first 60 days of research. Counts below 10 appear
        as “null”.
      </p>
      <p>
        Watch marks need a full 14 or 30 days of follow-up. Shortcut results describe page matches.
        They can’t confirm playback.
      </p>
      <p>Someone familiar with your viewing may recognize the pattern, even without titles.</p>
    </ReportReview>
  );
}
