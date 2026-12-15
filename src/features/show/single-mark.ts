import { z } from "zod";

// The revision orders writes for Undo. Only a collision needs an adjustment
// to recover the tap time. Legacy marks have no recorded adjustment.
export function singleMarker(revision: string, at: number) {
  const advance = Date.parse(revision) - at;
  return advance ? "1+" + String(advance) : "1";
}

export const singleMark = z
  .string()
  .regex(/^1(?:\+[1-9]\d*)?$/)
  .transform((value) => ({ advance: Number(value.slice(2)) }))
  .pipe(z.object({ advance: z.int().nonnegative() }));
