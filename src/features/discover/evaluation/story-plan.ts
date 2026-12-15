import { rankingApiVersion, type RankingInput } from "../../../integrations/anthropic/client";
import { requestFor } from "./budget";
import { schedule } from "./draw-schedule";
import { digest } from "./snapshot";
import { pilotPairs } from "./story-fixtures";
import { storyPatterns } from "./story-patterns";

export const draws = 2;
export const contrastCount = 7;
const variants = [
  { pastPatterns: false, candidatePremises: false },
  { pastPatterns: true, candidatePremises: false },
  { pastPatterns: false, candidatePremises: true },
  { pastPatterns: true, candidatePremises: true },
];
type Cell = (typeof variants)[number];

// With matched metadata, a slot reversal also swaps the premises. Count it once.
function contrasts({ pastPatterns, candidatePremises }: Cell) {
  return pilotPairs.flatMap(({ history, left, right, preferred, control, axis }) => {
    if (
      !history.length ||
      typeof left !== "object" ||
      typeof right !== "object" ||
      left.pattern === right.pattern
    )
      return [];
    const patterns = pastPatterns ? storyPatterns(history) : [];
    const preferences: RankingInput["preferences"] = [["Genre: Mystery", 1]];
    const request = (setups: string[]) => {
      const candidates = setups.map((premise, i) => ({
        slot: i + 1,
        traits: ["Genre: Mystery"],
        quality: 81,
        recommended: false,
        ...(candidatePremises ? { premise } : {}),
      }));
      const input = { preferences, ...(patterns.length ? { patterns } : {}), candidates };
      return requestFor(input, "rubric");
    };
    return [
      {
        axis,
        preferred,
        control,
        forward: request([left.text, right.text]),
        reverse: request([right.text, left.text]),
      },
    ];
  });
}

export function storyPlan() {
  const cases = variants.map((variant) => ({ variant, rows: contrasts(variant) }));
  const attempts = cases.reduce((n, c) => n + c.rows.length * 2 * draws, 0);
  if (attempts !== 112 || cases.some((c) => c.rows.length !== contrastCount))
    throw Error("Story pilot requires seven fixed contrasts in each cell");
  const fingerprint = digest({ rankingApiVersion, schedule, draws, cases });
  const request = cases[0]?.rows[0]?.forward;
  if (!request) throw Error("Missing story pilot request");
  const run = {
    version: 2,
    source: "synthetic",
    fingerprint,
    attempts,
    schedule,
    model: request.model,
    effort: request.output_config.effort,
    scope:
      "Authored references only. Compare opposite taste profiles across both slot orders. Stable first-slot choices count as ties. Controls have no reference. No viewer outcomes.",
    coldStartsSkipped: pilotPairs.filter((pair) => !pair.history.length).length,
    draws,
  };
  return { cases, run, limit: request.max_tokens };
}
