import type { History } from "./story-patterns";

type Pattern = History["patterns"][number];
function setup(pattern: Pattern, text: string) {
  if (text.length > 240) throw Error("Synthetic setup exceeds the premise budget");
  return { pattern, text };
}

// Only these authored strings can enter the trial. Missing and rejected are fixture states.
// This does not evaluate extraction or sanitization of any external prose.
const slow = setup("deliberate pace", "A clerk studies a missing ferry one tide at a time.");
const gradual = setup("deliberate pace", "A clerk spends a winter tracing a missing ferry.");
const urgent = setup(
  "urgent pace",
  "A clerk has one hour to trace a missing ferry before the locks close.",
);
const team = setup("ensemble", "Four clerks pool their different skills to track a missing ferry.");
const solo = setup("solo", "A solitary clerk sets out alone to trace a missing ferry.");
type Setup = ReturnType<typeof setup> | "missing" | "rejected";

interface Pair {
  // Fixed before any pilot. The reference never enters the request.
  control?: "mixed" | "sparse" | "unrelated";
  preferred?: "left" | "right";
  axis?: "pace" | "cast";
  history: History[];
  left: Setup;
  right: Setup;
}

function pace(family: number): History {
  return { family, signal: "liked", patterns: ["deliberate pace"] };
}

const sparse = [pace(1), pace(1), pace(1), pace(2), { ...pace(3), signal: null }];
const liked = [pace(1), pace(2), pace(3)];
const supported: History[] = [
  ...liked,
  ...[4, 5, 6].map((family): History => ({
    family,
    signal: "disliked",
    patterns: ["urgent pace"],
  })),
];
const ensemble: History[] = liked.map((row) => ({ ...row, patterns: ["ensemble"] }));

export const pairs: Pair[] = [
  { history: supported, left: slow, right: urgent, axis: "pace", preferred: "left" },
  { history: ensemble, left: solo, right: team, axis: "cast", preferred: "right" },
  {
    control: "mixed",
    history: [...liked, { ...pace(4), signal: "disliked" }],
    left: slow,
    right: urgent,
  },
  { control: "sparse", history: sparse, left: slow, right: urgent },
  { history: [], left: slow, right: urgent },
  { history: supported, left: slow, right: "missing" },
  { history: supported, left: "rejected", right: urgent },
  { control: "unrelated", history: ensemble, left: slow, right: urgent },
  { history: supported, left: slow, right: gradual },
  { history: supported, left: "missing", right: "missing" },
];

// Hold the stories, family counts and strength of evidence fixed.
// Only the operator pilot needs these two counterfactual profiles.
export const pilotPairs: Pair[] = [
  ...pairs,
  {
    axis: "pace",
    history: supported.map((row) => ({
      ...row,
      signal: row.signal === "liked" ? "disliked" : "liked",
    })),
    left: slow,
    right: urgent,
    preferred: "right",
  },
  {
    axis: "cast",
    history: liked.map((row) => ({ ...row, patterns: ["solo"] })),
    left: solo,
    right: team,
    preferred: "left",
  },
];
