import { expect, it } from "vitest";
import { report } from "./report";
import { markdown } from "./report-markdown";
import { freeze, type Outcome } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

function promote(slot: number) {
  const slots = Array.from({ length: 12 }, (_, i) => i + 1);
  return { order: [slot, ...slots.filter((s) => s !== slot)] };
}

async function compare(draws: Outcome["draws"][], stale: number[] = []) {
  const input = freeze(draws.map((_, i) => ({ ...sample(), stale, caseId: i + 1 })));
  const data = sampleOutcomes(input);
  data.outcomes.forEach((row, i) => {
    row.start = null;
    row.draws = draws[i] ?? [];
  });
  return report(input, data);
}

it("distinguishes visible reordering from overlap, even without any starts", async () => {
  const same = [promote(2), promote(2), promote(2)];
  const varying = [promote(2), promote(3), promote(4)];
  const summary = await compare([same, varying]);
  expect(summary.orders).toMatchObject({
    used: 6,
    sharedWithLocal: 36,
    unchanged: 0,
    repeatedSnapshots: 2,
    varyingSnapshots: 1,
  });
  expect(markdown(summary)).toContain("Final lists varied in 1 of 2 snapshots");
  expect(JSON.stringify(summary)).not.toMatch(/11,1,10,9,8,12|10,1,11,9,8,12|caseId/);
});

it("counts only final visible differences and excludes local fallbacks", async () => {
  const timeout = { failure: "timeout" } as const;
  const summary = await compare(
    [
      [promote(2), promote(3), timeout],
      [promote(4), timeout],
      [timeout, timeout],
    ],
    [10, 11],
  );
  expect(summary.orders).toMatchObject({
    used: 3,
    fallbacks: 4,
    repeatedSnapshots: 1,
    varyingSnapshots: 0,
  });
  const none = await compare([
    [promote(2), timeout],
    [timeout, timeout],
  ]);
  expect(none.orders).toMatchObject({ repeatedSnapshots: 0, varyingSnapshots: 0 });
  expect(markdown(none)).toContain("No snapshot had two");
});
