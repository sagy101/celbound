import { z } from "zod";
import { searchEvent } from "../research/search-event.ts";

export const searchChoice = searchEvent
  .omit({ kind: true })
  .extend({ grant: z.string().min(1).max(100) });
export type SearchChoice = z.infer<typeof searchChoice>;
export type SearchResult<T> = T & { searchGrant?: string };
