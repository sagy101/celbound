import { z } from "zod";
import { shortcutObservation } from "../../lib/shortcut-observation";

const issue = z.enum(["shortcut", "listing", "recommendation", "progress", "general"]);
export const feedbackSelection = z.strictObject({ issue });
export type FeedbackIssue = z.infer<typeof issue>;
const result = z.string().trim().min(1).max(500);
const message = feedbackSelection.extend({
  expected: result,
  actual: result,
  comment: z.string().trim().max(1000),
});
export type FeedbackDraft = z.infer<typeof message>;

const ranking = z.enum(["local", "claude", "shorter", "unavailable"]);
const diagnostics = z.union([
  z.strictObject({
    kind: z.literal("shortcut"),
    method: shortcutObservation.shape.method,
    aliasTried: z.boolean(),
    selectorTried: z.boolean(),
    seriesConfirmed: z.boolean(),
    episodeConfirmed: z.boolean(),
    destination: z.enum(["episode", "series", "choices", "search", "homepage"]),
    reason: shortcutObservation.shape.reason,
  }),
  z
    .strictObject({
      kind: z.literal("listing"),
      scope: z.enum(["series", "season"]),
      outcome: z.enum(["listed", "unlisted", "error"]),
      subscriptionMatch: z.boolean().nullable(),
    })
    .refine((d) => d.outcome === "listed" || d.subscriptionMatch === null),
  z.strictObject({
    kind: z.literal("recommendation"),
    ranking,
    served: ranking,
    fallback: z.enum(["pending", "cooldown", "shorter", "unavailable"]).nullable(),
  }),
  z.strictObject({
    kind: z.literal("recommendation"),
    categorySupplement: z.boolean(),
    localFill: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("progress"),
    operation: z.enum(["single", "season", "through", "initialize", "undo", "status", "catalog"]),
    marks: z.enum(["added", "removed", "unchanged", "mixed"]),
  }),
]);
export type FeedbackDiagnostics = z.infer<typeof diagnostics>;
const incident = z.strictObject({
  token: z.hash("sha256"),
  label: z.string().min(1).max(200),
  diagnostics,
});
export type FeedbackIncident = z.infer<typeof incident>;
export const feedbackVerification = feedbackSelection.extend({ incident });

// Only labels from published releases and this release candidate are shareable.
const release = z.enum([
  "v1.0.0-beta.2",
  "v1.0.0-beta.3",
  "v1.0.0-rc.1",
  "v1.0.0-rc.2",
  "v1.0.0-rc.3",
  "v1.0.0-rc.4",
  "v1.0.0-rc.5",
  "v1.0.0-rc.6",
  "v1.0.0-rc.7",
  "v1.0.0-rc.8",
  "v1.0.0-rc.9",
  "v1.0.0-rc.10",
]);
export const feedbackVersion =
  release.safeParse(
    typeof document === "undefined" ? undefined : document.documentElement.dataset.appVersion,
  ).data ?? null;

const credentialPatterns = [
  /(?:\b|_)(?:passphrase(?:[-_ ]?hash)?|secret[-_ ]?access[-_ ]?key|access[-_ ]?key[-_ ]?id)["']?\s*[:=]\s*\S/i,
  /(?:\b|_)(?:client[-_ ]?id|encryption[-_ ]?key|myepisodes[-_ ]?key|etp_rt)["']?\s*[:=]\s*\S/i,
  /\$argon2id\$v=\d+\$m=\d+,t=\d+,p=\d+\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+/,
  /(?:\b|_)(?:password|passwd|pwd|secret|token|authorization|cookie|api[-_ ]?key|access[-_ ]?token|client[-_ ]?secret)["']?\s*[:=]\s*\S/i,
  /\bbearer\s+\S+|\b(?:gh[pousr]_|github_pat_|sk-)[\w-]{12,}/i,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+|\b[a-f\d]{32,}\b/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|:\/\/[^\s/]+:[^\s/]+@/i,
];
const sensitive =
  /(?:\w+:\/\/|www\.|\S+@\S+|\b(?:\d{1,3}\.){3}\d{1,3}\b|\b(?:\d[ .()+-]*){9,}|\b[\w-]+\.(?:com|net|org|io|dev|app|local|invalid)\b)/i;

export function feedbackRisk(draft: FeedbackDraft) {
  const text = [draft.expected, draft.actual, draft.comment].join("\n");
  if (credentialPatterns.some((pattern) => pattern.test(text))) return "credential";
  return sensitive.test(text) ? "sensitive" : null;
}

export const feedbackReport = z
  .strictObject({
    version: z.literal(1),
    message,
    diagnostics: diagnostics.optional(),
    release: release.optional(),
  })
  .refine(({ message, diagnostics }) => {
    if (!diagnostics) return true;
    return message.issue === diagnostics.kind;
  });

export function feedbackPreview(
  draft: FeedbackDraft,
  selected: FeedbackIncident | null,
  includeVersion: boolean,
) {
  if (feedbackRisk(draft) === "credential") throw Error("Remove likely credentials before review.");
  const data = feedbackReport.parse({
    version: 1,
    message: draft,
    ...(selected && { diagnostics: incident.parse(selected).diagnostics }),
    ...(includeVersion && { release: feedbackVersion }),
  });
  return JSON.stringify(data, null, 2);
}

export function feedbackSummary(d: FeedbackDiagnostics) {
  switch (d.kind) {
    case "shortcut": {
      const series = d.seriesConfirmed ? "Series matched" : "Series unverified";
      const episode = d.episodeConfirmed ? "episode matched" : "episode unverified";
      return `${series}, ${episode}. Offered ${d.destination} (${d.reason.replaceAll("-", " ")}).`;
    }
    case "listing": {
      const match =
        d.subscriptionMatch === null
          ? ""
          : d.subscriptionMatch
            ? " A subscription matched."
            : " No subscription matched.";
      return `One ${d.scope} lookup returned “${d.outcome}”.${match}`;
    }
    case "progress":
      return `Operation “${d.operation}” recorded watch marks as ${d.marks}.`;
    case "recommendation":
      if ("ranking" in d) return `Ranking “${d.ranking}” served “${d.served}”.`;
      if (d.categorySupplement) return "The selection included a category supplement.";
      return d.localFill
        ? "The selection included a local fill."
        : "No category supplement or local fill.";
  }
}
