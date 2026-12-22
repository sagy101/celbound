import { z } from "zod";
import { contributionReport } from "./contribution-summary";
import { feedbackReport, feedbackRisk } from "./feedback";

const report = z.union([feedbackReport, contributionReport]);
const maxBytes = 16 * 1024;

// Both endpoints check the exact bytes generated for review. Round-tripping
// rejects duplicate keys and text that validation would silently trim.
export function parseReport(json: string): "feedback" | "summary" | null {
  if (json.length > maxBytes || new TextEncoder().encode(json).byteLength > maxBytes) return null;
  try {
    const data = report.safeParse(JSON.parse(json)).data;
    if (!data || JSON.stringify(data, null, 2) !== json) return null;
    if ("message" in data) return feedbackRisk(data.message) === "credential" ? null : "feedback";
    return "summary";
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}
