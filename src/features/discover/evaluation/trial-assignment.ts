import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { digest } from "./snapshot";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const calendar = z.strictObject({
  version: z.literal(1),
  source: z.literal("synthetic"),
  seed: z.string().regex(/^[a-f0-9]{32}$/),
  policyHash: hash,
  editions: z.array(
    z.strictObject({
      issue: z.int().positive(),
      publishedAt: z.int().nonnegative().max(8_640_000_000_000_000),
      eligible: z.boolean(),
      snapshot: hash,
    }),
  ),
});

interface Slot {
  issue: number;
  publishedAt: number;
  assigned: "local" | "claude";
}

// Eligibility and the full calendar are frozen before any served ranks, views or outcomes.
export function assign(source: object) {
  const input = calendar.parse(source);
  const issues = new Set<number>();
  let last = -1;
  for (const { issue, publishedAt } of input.editions) {
    if (issues.has(issue) || publishedAt <= last) throw Error("Duplicate or unordered edition");
    issues.add(issue);
    last = publishedAt;
  }
  const eligible = input.editions.filter((e) => e.eligible);
  if (!eligible.length) throw Error("No eligible editions");
  const pairs: [Slot, Slot][] = [];
  for (let i = 0; i < eligible.length; i += 2) {
    const a = eligible[i],
      b = eligible[i + 1];
    if (!a || !b) throw Error("Incomplete pair");
    // One independent bit per pair. Version fixes the draw algorithm across reloads.
    const draw = digest({ version: input.version, seed: input.seed, pair: pairs.length });
    const localFirst = parseInt(draw.slice(0, 2), 16) < 128;
    pairs.push([
      { issue: a.issue, publishedAt: a.publishedAt, assigned: localFirst ? "local" : "claude" },
      { issue: b.issue, publishedAt: b.publishedAt, assigned: localFirst ? "claude" : "local" },
    ]);
  }
  return {
    version: input.version,
    source: input.source,
    seed: input.seed,
    calendarHash: digest(input),
    skipped: input.editions.length - eligible.length,
    pairs,
  };
}

export function verifyAssignment(source: object, saved: object) {
  const expected = assign(source);
  if (!isDeepStrictEqual(expected, saved)) throw Error("Changed calendar or assignment");
  return expected;
}

export function syntheticCalendar() {
  return {
    version: 1,
    source: "synthetic",
    seed: "de248ed6c8e90cb3d42c38741a7c532a",
    policyHash: digest({ local: "fixture-v1", claude: "fixture-v1" }),
    editions: Array.from({ length: 50 }, (_, i) => ({
      issue: 900001 + i,
      publishedAt: Date.UTC(2026, 0, 1 + i),
      eligible: i !== 1 && i !== 24,
      snapshot: digest({ fictionalSlate: i }),
    })),
  };
}
