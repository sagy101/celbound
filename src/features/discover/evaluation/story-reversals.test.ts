import { expect, it } from "vitest";
import { storyPlan } from "./story-plan";
import { storyResults } from "./story-results";

const first = { order: [1, 2] };
const second = { order: [2, 1] };
const failed = { failure: "timeout" };

it("distinguishes a reversed taste from slot bias or a failed order for each story contrast", () => {
  const plan = storyPlan();
  const recording = plan.cases.flatMap(({ rows }) =>
    rows.map(({ preferred }) => {
      const correct = preferred === "left" ? first : second;
      const incorrect = preferred === "left" ? second : first;
      return {
        forward: [correct, incorrect],
        reverse: [incorrect, correct],
      };
    }),
  );
  const matched = storyResults(plan, recording).cells.at(-1);
  expect(matched).toMatchObject({
    reversals: {
      pace: { bothCorrect: 1, bothWrong: 1, unchanged: 0, inconclusive: 0 },
      cast: { bothCorrect: 1, bothWrong: 1, unchanged: 0, inconclusive: 0 },
    },
  });
  // Break the mirrored pace responses only. A positional choice and
  // a missing reply cannot be interpreted as a taste for either story.
  const interrupted = recording.map((row, index) =>
    index === recording.length - 2 ? { ...row, reverse: [second, failed] } : row,
  );
  expect(storyResults(plan, interrupted).cells.at(-1)?.reversals).toEqual({
    pace: { bothCorrect: 0, bothWrong: 0, unchanged: 0, inconclusive: 2 },
    cast: { bothCorrect: 1, bothWrong: 1, unchanged: 0, inconclusive: 0 },
  });
});
