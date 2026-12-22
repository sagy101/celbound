import { useEffect, useState } from "react";
import type { FeedbackIncident, FeedbackIssue } from "./feedback";
import { listFeedbackIncidents } from "./feedback-commands";

const hints = {
  shortcut: "Check which series and episode matched and which page was offered.",
  listing: "Check the listing result and whether any subscription matched.",
  recommendation: "Check how Celbound ranked or filled the picks.",
  progress: "Check how one action affected watch marks.",
};

export type Selection = FeedbackIncident | "choose" | null;

export function IncidentChoice({
  issue,
  selected,
  select,
}: {
  issue: Exclude<FeedbackIssue, "general">;
  selected: Selection;
  select: (choice: Selection) => void;
}) {
  const [events, setEvents] = useState<FeedbackIncident[] | "error" | null>(null);
  useEffect(() => {
    let active = true;
    void listFeedbackIncidents({ data: { issue } }).then(
      (result) => {
        if (active) setEvents(result);
      },
      () => {
        if (active) setEvents("error");
      },
    );
    return () => {
      active = false;
    };
  }, [issue]);
  if (!events) return <p role="status">Checking for matching research…</p>;
  if (events === "error" || !events.length)
    return (
      <p role="status">
        {events === "error"
          ? "Couldn’t check research."
          : "No matching incident could be identified in active research."}{" "}
        You can still use text alone.
      </p>
    );
  return (
    <div className="research-choices">
      <label>
        <input
          type="checkbox"
          checked={!!selected}
          onChange={(e) => {
            select(e.target.checked ? "choose" : null);
          }}
        />
        Include diagnostics
      </label>
      <p>{hints[issue]}</p>
      {selected && (
        <fieldset>
          <legend>Choose your incident</legend>
          <p>If you’re unsure, leave diagnostics off. Times stay here.</p>
          {events.map((event) => (
            <label key={event.token}>
              <input
                type="radio"
                name="incident"
                checked={event === selected}
                onChange={() => {
                  select(event);
                }}
              />
              {event.label}
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}
