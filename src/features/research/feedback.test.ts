import { expect, it, vi } from "vitest";
import { feedbackPreview, feedbackRisk, feedbackVersion, type FeedbackIncident } from "./feedback";

const draft = {
  issue: "progress",
  expected: "Keep my mark",
  actual: "Undo removed it",
  comment: "After a refresh",
} as const;
const incident: FeedbackIncident = {
  token: "a".repeat(64),
  label: "Local timestamp",
  diagnostics: { kind: "progress", operation: "undo", marks: "removed" },
};

it("builds only the reviewed draft and optional evidence, keeping selection details local", () => {
  expect(feedbackRisk(draft)).toBeNull();
  expect(feedbackPreview(draft, incident, false)).toBe(
    JSON.stringify({ version: 1, message: draft, diagnostics: incident.diagnostics }, null, 2),
  );
  const general = { ...draft, issue: "general" } as const;
  expect(feedbackPreview(general, null, false)).toBe(
    JSON.stringify({ version: 1, message: general }, null, 2),
  );
  expect(() => feedbackPreview(general, incident, false)).toThrow();
  expect(() => feedbackPreview({ ...draft, expected: " " }, null, false)).toThrow();
  expect(() => feedbackPreview({ ...draft, actual: "a".repeat(501) }, null, false)).toThrow();
  expect(() => feedbackPreview({ ...draft, comment: "a".repeat(1001) }, null, false)).toThrow();
  const extra = { ...draft, device: "private" };
  expect(() => feedbackPreview(extra, null, false)).toThrow();
  const bad = { ...incident, diagnostics: { ...incident.diagnostics, episodeId: 909090 } };
  expect(() => feedbackPreview(draft, bad, false)).toThrow();
});

it("excludes an unpublished build", () => {
  expect(feedbackVersion).toBeNull();
  expect(() => feedbackPreview(draft, null, true)).toThrow();
});

it.each([
  "password = dummy",
  "passphrase=dummy-example-value",
  "APP_PASSPHRASE_HASH=dummy-example-value",
  "R2_SECRET_ACCESS_KEY=dummy-example-value",
  "R2_ACCESS_KEY_ID=dummy-example-value",
  "MAL_CLIENT_ID=dummy-example-value",
  "DATA_ENCRYPTION_KEY=dummy-example-value",
  "Myepisodes_KEY=dummy-example-value",
  "etp_rt=dummy-example-value",
  "Saved $argon2id$v=19$m=65536,t=3,p=1$" + "Z".repeat(22) + "$" + "Z".repeat(43),
  "SERVICE_API_KEY=dummy",
  "CELBOUND_PASSWORD=dummy",
  "SERVICE_BEARER_TOKEN=dummy",
  "eyJhbGciOiJIUzI1NiJ9.eyJmaWN0aW9uIjoiZHVtbXkifQ.dummy123456",
  "0123456789abcdef0123456789abcdef",
  "api-key: dummy",
  "Authorization: Bearer dummy",
  "token=dummy",
  "ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "sk-dummy-example-0123456789",
  "https://user:dummy@example.invalid",
])("blocks likely credentials in every field (%#)", (secret) => {
  for (const key of ["expected", "actual", "comment"]) {
    const unsafe = { ...draft, [key]: secret };
    expect(feedbackRisk(unsafe)).toBe("credential");
    expect(() => feedbackPreview(unsafe, null, false)).toThrow();
  }
});
it("allows descriptions of setup fields without pasted values", () => {
  const description = { ...draft, comment: "I changed the passphrase and R2_ACCESS_KEY_ID." };
  expect(feedbackRisk(description)).toBeNull();
  expect(feedbackPreview(description, null, false)).toContain(description.comment);
});

it.each(["fiction@example.invalid", "https://example.invalid", "192.0.2.1", "555-010-1234"])(
  "warns on sensitive text (%#)",
  (comment) => {
    const message = { ...draft, comment };
    expect(feedbackRisk(message)).toBe("sensitive");
    expect(feedbackPreview(message, null, false)).toContain(comment);
  },
);

it.each([
  ["v1.0.0-rc.9", "v1.0.0-rc.9"],
  ["v1.0.0-rc.10", "v1.0.0-rc.10"],
  ["v1.0.0-rc.10+private", null],
  ["v8.0.0", null],
])("only offers known releases (%#)", async (appVersion, expected) => {
  vi.stubGlobal("document", { documentElement: { dataset: { appVersion } } });
  vi.resetModules();
  try {
    const feedback = await import("./feedback");
    expect(feedback.feedbackVersion).toBe(expected);
    expect(feedback.feedbackPreview(draft, null, false)).not.toContain("release");
    if (expected) expect(feedback.feedbackPreview(draft, null, true)).toContain(expected);
    else expect(() => feedback.feedbackPreview(draft, null, true)).toThrow();
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});
