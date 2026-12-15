import { z } from "zod";
import { confirmationFeasibility } from "./confirmation-feasibility";
import { comparisonBallots } from "./inputs";
import { checkIdentities, checkPublications, pilotEditions } from "./pilot-key";
import { publicationTime, windowMs, type Frozen } from "./snapshot";

const id = z.int().positive();
const mapping = z.strictObject({
  version: z.literal(1),
  development: z.hash("sha256"),
  confirmation: z.hash("sha256"),
  families: z.array(z.strictObject({ id, family: id })),
});

function familiesFor(development: Frozen, confirmation: Frozen, text?: string) {
  const assignments = new Map<number, number>();
  if (text === undefined) return assignments;
  const map = mapping.parse(JSON.parse(text));
  if (map.development !== development.sha256 || map.confirmation !== confirmation.sha256)
    throw Error("Family evidence does not match both samples");
  for (const entry of map.families) {
    if (assignments.has(entry.id)) throw Error("Repeated family assignment");
    assignments.set(entry.id, entry.family);
  }
  return assignments;
}

async function inspect(input: Frozen, assignments: Map<number, number>) {
  const inputs = await comparisonBallots(input);
  const editions = pilotEditions(input, inputs);
  checkPublications(editions, input.cases);
  const ballots = new Set(editions.map((edition) => edition.key));
  const titles = input.cases.flatMap((s) => s.candidates);
  const missing = new Set(titles.filter((c) => !assignments.has(c.id)).map((c) => c.id));
  const noAvailableSlots = editions.filter(({ snapshot, slots }) =>
    slots.every((id) => snapshot.stale.includes(id)),
  ).length;
  return {
    inputs,
    eligible: editions.map((e) => e.snapshot),
    summary: {
      editions: input.cases.length,
      eligible: editions.length,
      distinct: ballots.size,
      noAvailableSlots,
    },
    cases: new Set(input.cases.map((s) => s.caseId)),
    releases: new Set(titles.map((c) => c.id)),
    series: new Set(titles.flatMap((c) => c.tmdbId ?? [])),
    families: new Set(titles.flatMap((c) => assignments.get(c.id) ?? [])),
    missing,
    ballots,
  };
}

function sharedCount<T>(a: Set<T>, b: Set<T>) {
  return [...a].filter((value) => b.has(value)).length;
}

// Compare the entire catalogs before opening labels. Late exclusions do not undo overlap.
export async function inspectSplit(development: Frozen, confirmation: Frozen, text?: string) {
  const assignments = familiesFor(development, confirmation, text);
  checkIdentities([...development.cases, ...confirmation.cases], assignments);
  const a = await inspect(development, assignments);
  const b = await inspect(confirmation, assignments);
  const end = Math.max(...development.cases.map(publicationTime)) + windowMs;
  const afterFollowUp = confirmation.cases.every((s) => s.cutoff > end);
  const shared = {
    cases: sharedCount(a.cases, b.cases),
    releases: sharedCount(a.releases, b.releases),
    series: sharedCount(a.series, b.series),
    families: sharedCount(a.families, b.families),
    ballots: sharedCount(a.ballots, b.ballots),
  };
  const missingFamilies = new Set([...a.missing, ...b.missing]).size;
  const overlap = !afterFollowUp || Object.values(shared).some((n) => n > 0);
  const unresolved =
    missingFamilies > 0 || [a, b].some(({ summary: s }) => s.eligible === s.noAvailableSlots);
  return {
    assignments,
    // Reuse the verified ballots in offline planning. Only report is printable.
    confirmationInputs: b.inputs,
    report: {
      version: 1,
      status: overlap ? "overlap" : unresolved ? "unresolved" : "separate",
      development: a.summary,
      confirmation: b.summary,
      confirmationFeasibility: confirmationFeasibility(
        confirmation,
        b.eligible,
        b.missing.size ? undefined : assignments,
      ),
      afterFollowUp,
      shared,
      missingFamilies,
    },
  };
}

export async function checkSplit(development: Frozen, confirmation: Frozen, text?: string) {
  const { report } = await inspectSplit(development, confirmation, text);
  return report;
}
