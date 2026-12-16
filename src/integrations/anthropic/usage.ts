import { z } from "zod";

// Select only numeric counters from the response. Stored records reject extra fields.
const tokens = z.strictObject({
  input_tokens: z.int().positive(),
  output_tokens: z.int().positive(),
  cache_creation_input_tokens: z.int().nonnegative().optional(),
  cache_read_input_tokens: z.int().nonnegative().optional(),
});
export const rankingRun = z.strictObject({
  elapsedMs: z.int().nonnegative(),
  usage: tokens.optional(),
});
export type RankingRun = z.infer<typeof rankingRun>;
export const reportedUsage = z.object({ model: z.string(), usage: z.object(tokens.shape) });
