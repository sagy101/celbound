import { createServerFn } from "@tanstack/react-start";
import { feedbackSelection, feedbackVerification } from "./feedback";
import { feedbackIncidents, stillAvailable } from "./feedback.server";

// Selection stays on this installation. The message never enters a server request.
export const listFeedbackIncidents = createServerFn({ method: "POST" })
  .validator(feedbackSelection)
  .handler(({ data }) => feedbackIncidents(data.issue));
export const verifyFeedbackIncident = createServerFn({ method: "POST" })
  .validator(feedbackVerification)
  .handler(({ data }) => stillAvailable(data.issue, data.incident));
