import { z } from "zod";
import { publicationTime, windowMs, type Frozen } from "./snapshot";

// Only held-out scoring uses wall time. Every case needs follow-up, even
// when its ballot was skipped. Full evidence validation remains in replay.
export function confirmationClock(input: Frozen, asOf: number) {
  const last = Math.max(...input.cases.map(publicationTime));
  return {
    mature: last + windowMs <= asOf,
    capture: z
      .object({ started: z.int().min(last), elapsedMs: z.int().nonnegative() })
      .refine(({ started, elapsedMs }) => started + elapsedMs <= asOf),
    labels: z.object({ outcomes: z.array(z.object({ followedThrough: z.int().max(asOf) })) }),
  };
}
