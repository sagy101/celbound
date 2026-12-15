import { z } from "zod";
import { comparisonBallots } from "./inputs";
import { checkStandardCases } from "./recording";
import {
  digest,
  editionIndex,
  pair,
  publicationTime,
  readFrozen,
  windowMs,
  type Frozen,
  type Outcome,
} from "./snapshot";

const instant = z.int().nonnegative().max(8640000000000000);
const mark = z.strictObject({
  at: instant,
  source: z.enum(["manual", "import", "crunchyroll"]),
  action: z.enum(["episode", "bulk"]),
  seasonNumber: z.int().nonnegative(),
  episodeNumber: z.int().nonnegative(),
  undone: z.boolean(),
  priorWatches: z.int().nonnegative(),
});
const series = z.strictObject({
  tmdbId: z.int().positive(),
  history: z.enum(["new", "prior", "readded"]),
  marks: z.array(mark),
});
const actions = z.strictObject({
  version: z.literal(1),
  sha256: z.hash("sha256"),
  observedFrom: instant,
  observedThrough: instant,
  continuous: z.literal(true),
  series: z.array(series),
});

function firstRegular(row: z.infer<typeof series>) {
  if (row.history !== "new") return;
  const regular = row.marks.filter((m) => !m.undone && m.seasonNumber > 0 && m.episodeNumber > 0);
  const earliest = regular.reduce((time, m) => Math.min(time, m.at), Infinity);
  const group = regular.filter((m) => m.at === earliest);
  // A season edit writes several rows at one instant. Check all of them
  // before rejecting a tie, without promoting a later individual mark.
  const start = group.find(
    (m) => m.source === "manual" && m.action === "episode" && m.priorWatches === 0,
  );
  if (start && group.length > 1) throw Error("Ambiguous first mark");
  return start;
}

type Start = NonNullable<Outcome["start"]>;
function membershipCheck(input: Frozen, development?: Frozen) {
  const libraries = [...(development?.cases ?? []), ...input.cases].map(({ cutoff, library }) => ({
    cutoff,
    ids: new Set(library),
  }));
  return (row: z.infer<typeof series>, selected: number, tap: number) => {
    // A first Add after selection is valid. A later absence before the tap proves a re-add,
    // even if that snapshot could not recommend the series or was published after the tap.
    let firstPresent = tap;
    let lastAbsent = selected;
    for (const { cutoff, ids } of libraries) {
      if (cutoff >= tap) continue;
      if (ids.has(row.tmdbId)) firstPresent = Math.min(firstPresent, cutoff);
      else lastAbsent = Math.max(lastAbsent, cutoff);
    }
    // Undo withdraws credit for the watch, not proof that it was in the Library.
    for (const mark of row.marks)
      if (mark.source === "manual") firstPresent = Math.min(firstPresent, mark.at);
    if (firstPresent < lastAbsent) throw Error("New history conflicts with earlier membership");
  };
}

function allocate(
  input: Frozen,
  data: z.infer<typeof actions>,
  checkMembership: ReturnType<typeof membershipCheck>,
) {
  const index = editionIndex(input.cases);
  const remaining = new Set(index.series);
  const starts = new Map<number, Start[]>();
  for (const row of data.series) {
    if (!remaining.delete(row.tmdbId)) throw Error("Repeated or unexpected series");
    if (row.marks.some((m) => m.at < data.observedFrom || m.at > data.observedThrough))
      throw Error("Mark outside observation");
    const first = firstRegular(row);
    if (!first) continue;
    const edition = index.latest(row.tmdbId, first.at);
    if (!edition) continue;
    checkMembership(row, edition.cutoff, first.at);
    const group = starts.get(edition.caseId) ?? [];
    group.push({
      id: edition.id,
      at: first.at,
      source: "manual",
      action: "episode",
      seasonNumber: first.seasonNumber,
      episodeNumber: first.episodeNumber,
      priorWatches: 0,
      undone: false,
    });
    starts.set(edition.caseId, group);
  }
  if (remaining.size) throw Error("Missing series history");
  return starts;
}

// Input is the complete, independently reviewed action set, never current
// watch_state alone. A missing title or interrupted window cannot become a null.
export async function deriveStarts(
  manifest: Frozen,
  source: object,
  asOf: number,
  development?: Frozen,
) {
  const input = readFrozen(JSON.stringify(manifest));
  const evidenceHash = digest(source);
  const data = actions.parse(source);
  if (
    data.sha256 !== input.sha256 ||
    data.observedThrough > instant.parse(asOf) ||
    input.cases.some(
      (s) =>
        data.observedFrom > publicationTime(s) ||
        data.observedThrough < publicationTime(s) + windowMs,
    )
  )
    throw Error("Incomplete follow-up or mismatched evidence");
  checkStandardCases(input, await comparisonBallots(input));
  const starts = allocate(input, data, membershipCheck(input, development));
  const outcomes = input.cases.map(({ caseId }): Outcome => {
    const [first, next] = (starts.get(caseId) ?? []).sort((a, b) => a.at - b.at);
    if (first && first.at === next?.at) throw Error("Ambiguous first start");
    return { caseId, start: first ?? null, followedThrough: data.observedThrough, draws: [] };
  });
  const labels = { sha256: input.sha256, outcomes };
  pair(input, labels);
  return { labels, evidenceHash };
}
