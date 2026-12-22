import { expect, it } from "vitest";
import { contributionSummary } from "./contribution-summary";
import { parseReport } from "./delivery-schema";
import type { ResearchEvent } from "./events";
import { feedbackPreview } from "./feedback";

const message = {
  issue: "progress",
  expected: "Keep a watch mark",
  actual: "The watch mark disappeared",
  comment: "",
} as const;
const diagnostics = { kind: "progress", operation: "undo", marks: "removed" } as const;
const reviewed = feedbackPreview(
  message,
  { label: "Local choice", token: "a".repeat(64), diagnostics },
  false,
);

function exported(value: object) {
  return JSON.stringify(value, null, 2);
}

it("accepts both the exact text-only draft and a reviewed incident", () => {
  expect(parseReport(feedbackPreview({ ...message, issue: "general" }, null, false))).toBe(
    "feedback",
  );
  expect(parseReport(reviewed)).toBe("feedback");
  expect(parseReport(exported({ version: 1, message, diagnostics, release: "v1.0.0-rc.10" }))).toBe(
    "feedback",
  );
  const longText = "\u0001".repeat(500);
  expect(
    parseReport(
      feedbackPreview(
        { ...message, expected: longText, actual: longText, comment: longText.repeat(2) },
        null,
        false,
      ),
    ),
  ).toBe("feedback");
});

it.each([
  "",
  "{",
  "null",
  "true",
  "[]",
  "{}",
  " ".repeat(16384) + reviewed,
  reviewed.replace('"version": 1', '"version": 1, "version": 1'),
  reviewed.replace('"comment": ""', '"comment": "omitted", "comment": ""'),
  reviewed.replace('"comment": ""', '"comment": " "'),
])("rejects malformed or ambiguous input (%#)", (json) => {
  expect(parseReport(json)).toBeNull();
});

it.each([
  { version: 2 },
  { release: "private-build" },
  { timestamp: 42 },
  { message: { ...message, name: "extra" } },
  { message: { ...message, comment: "a".repeat(1001) } },
  { message: { ...message, actual: "" } },
  { message: { ...message, issue: "shortcut" } },
  { diagnostics: { ...diagnostics, token: "private" } },
  { diagnostics: { ...diagnostics, operation: "other" } },
])("rejects altered feedback outside the versioned allowlist (%#)", (patch) => {
  expect(parseReport(exported({ version: 1, message, diagnostics, ...patch }))).toBeNull();
});

it.each(["expected", "actual", "comment"])(
  "rechecks credentials in %s without trusting the sender",
  (field) => {
    const unsafe = { ...message, [field]: "APP_PASSPHRASE_HASH=dummy" };
    expect(parseReport(exported({ version: 1, message: unsafe }))).toBeNull();
  },
);

function summary(count: number) {
  const events = Array.from({ length: count }, (_, i): ResearchEvent => ({
    version: 1,
    id: "00000000-0000-4000-8000-" + String(i).padStart(12, "0"),
    interval: "00000000-0000-4000-8000-000000100000",
    at: 1,
    scope: "library",
    payload: { kind: "actions", action: "dismiss", tmdbId: i + 1, animeId: i + 1 },
  }));
  return contributionSummary(events, 0, []);
}

it.each([10, 25, 50, 100])("round trips an authentic summary for %i distinct series", (count) => {
  expect(parseReport(JSON.stringify(summary(count), null, 2))).toBe("summary");
});

it("keeps suppressed groups, coarse bins and the closed reporting period", () => {
  expect(summary(9)).toBeNull();
  const data = summary(10);
  if (!data) throw Error("Expected one reportable group");
  for (const dismissed of [null, "0-9", 10, "10", "10-25"]) {
    expect(
      parseReport(exported({ ...data, distinctSeries: { ...data.distinctSeries, dismissed } })),
    ).toBeNull();
  }
  for (const patch of [
    { version: 2 },
    { period: "last 60 days" },
    { extra: 1 },
    { distinctSeries: { ...data.distinctSeries, ids: [1] } },
    { distinctSeries: { dismissed: "10-24" } },
  ]) {
    expect(parseReport(exported({ ...data, ...patch }))).toBeNull();
  }
});
