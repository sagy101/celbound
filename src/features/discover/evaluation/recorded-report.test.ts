import { expect, it } from "vitest";
import { pairedReport } from "./paired-report";
import { schedule } from "./draw-schedule";
import { comparisonBallots, requestsFor } from "./inputs";
import { recordingPlan, type CaptureRun } from "./recording";
import { recordedReport, report } from "./report";
import { digest, freeze } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

async function fixture() {
  const first = sample();
  const second = {
    ...first,
    caseId: 2,
    cutoff: first.cutoff + 15 * 86400000,
    candidates: first.candidates.map((c) => ({ ...c, quality: c.quality + 1 })),
  };
  const input = freeze([
    first,
    second,
    { ...second, caseId: 3, cutoff: second.cutoff + 15 * 86400000, events: [] },
  ]);
  const labels = sampleOutcomes(input);
  const [a, b, cold] = labels.outcomes;
  if (!a || !b?.start || !cold) throw Error("Missing fixture");
  b.start.id = 2;
  cold.start = null;
  cold.draws = [];
  const requests = requestsFor(await comparisonBallots(input), "deployed");
  function score(run?: CaptureRun) {
    const rows = labels.outcomes.map(({ caseId, draws }) => ({ caseId, draws }));
    const plan = recordingPlan(input, "deployed", 1, requests, run);
    const recording = { planHash: digest(plan), rows };
    return recordedReport(input, labels, { plan, result: digest(recording) }, recording);
  }
  return { input, labels, requests, score };
}

it("accepts a complete legacy receipt without requiring a draw for the cold case", async () => {
  const { score } = await fixture();
  expect(await score()).toMatchObject({ orders: { draws: 2 }, pairedLocal: { count: 2 } });
});

it("rejects an internally consistent receipt omitting one eligible case", async () => {
  const { input, labels, requests, score } = await fixture();
  requests.shift();
  const row = labels.outcomes[0];
  if (!row) throw Error("Missing fixture");
  row.draws.length = 0;
  expect((await report(input, labels)).pairedLocal?.count).toBe(1);
  await expect(score()).rejects.toThrow(/request mismatch/i);
});

it("rejects a pair of swapped request payloads even with fresh recording hashes", async () => {
  const { requests, score } = await fixture();
  const [a, b] = requests;
  if (!a || !b) throw Error("Missing requests");
  expect(digest(a.request)).not.toBe(digest(b.request));
  [a.request, b.request] = [b.request, a.request];
  await expect(score()).rejects.toThrow(/request mismatch/i);
});

it("requires the reported policy to belong to its recorded run", async () => {
  const { score } = await fixture();
  await expect(
    score({
      id: "00000000-0000-4000-8000-000000000001",
      schedule,
      arms: ["rubric"],
    }),
  ).rejects.toThrow(/missing policy/i);
});

const pilot: CaptureRun["arms"] = ["adaptive", "adaptiveMedium", "sonnet", "sonnetMedium"];

type Repeat = "alias" | "remap" | "new title";

async function recording(arms: CaptureRun["arms"] | undefined, draws: number, repeat?: Repeat) {
  const first = sample();
  const second = {
    ...first,
    caseId: 2,
    publishedAt: first.cutoff + 2,
    stale: repeat === "alias" ? [101] : [],
    candidates: first.candidates.map((c) => ({
      ...c,
      id: repeat === "remap" ? c.id : c.id + 100,
      tmdbId: c.id === 1 && repeat !== "alias" ? 901 : c.tmdbId,
    })),
  };
  const input = freeze(repeat ? [first, second] : [first]);
  const labels = sampleOutcomes(input);
  for (const row of labels.outcomes) {
    row.start = null;
    row.followedThrough += 2;
  }
  const ballots = await comparisonBallots(input);
  function evidence(arm: CaptureRun["arms"][number]) {
    const run: CaptureRun | undefined = arms
      ? { id: "00000000-0000-4000-8000-000000000001", schedule, arms }
      : undefined;
    const plan = recordingPlan(input, arm, draws, requestsFor(ballots, arm), run);
    const rows = labels.outcomes.map((row) => ({
      caseId: row.caseId,
      draws: Array.from({ length: draws }, () => row.draws).flat(),
    }));
    const recorded = { planHash: digest(plan), rows };
    return { arm, receipt: { plan, result: digest(recorded) }, recorded };
  }
  const a = evidence("adaptive");
  const b = evidence(arms?.includes("deployed") ? "deployed" : "adaptiveMedium");
  return {
    single: () => recordedReport(input, labels, a.receipt, a.recorded),
    paired: () => pairedReport(input, labels, a, b),
  };
}

it.each(["single", "paired"] as const)(
  "verifies the adaptive pilot design in a %s recording",
  async (mode) => {
    const read = async (arms: CaptureRun["arms"] | undefined, draws: number, repeat?: Repeat) =>
      (await recording(arms, draws, repeat))[mode]();
    await expect(read(pilot, 3)).resolves.toBeDefined();
    await expect(read(["adaptive", "deployed"], 3, "alias")).resolves.toBeDefined();
    await expect(read(undefined, 3, "alias")).resolves.toBeDefined();
    await expect(read(pilot, 3, "new title")).resolves.toBeDefined();
    await expect(read(pilot, 3, "alias")).rejects.toThrow(/distinct/);
    await expect(read(pilot, 3, "remap")).rejects.toThrow(/Conflicting/);
    await expect(read(pilot, 1)).rejects.toThrow();
    await expect(read(pilot.slice(0, 2), 3)).rejects.toThrow();
    await expect(read(pilot.toReversed(), 3)).rejects.toThrow();
  },
);
