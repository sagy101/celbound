import { z } from "zod";
import { maxPlayedIntervals } from "../../domain/playback/coverage";
import type { PlaybackCheckpoint } from "../../lib/cinema";

const second = z.number().nonnegative();
export const checkpointSchema = z
  .strictObject({
    session: z.uuidv4(),
    sequence: z.int().positive(),
    event: z.enum([
      "start",
      "resume",
      "checkpoint",
      "pause",
      "seek",
      "stop",
      "end",
      "tracks",
      "stall",
    ]),
    duration: z.number().positive().max(86400),
    position: second,
    intervals: z
      .array(z.tuple([second, second]))
      .max(maxPlayedIntervals)
      .optional(),
  })
  .refine(
    ({ duration, position, intervals }) =>
      position <= duration &&
      (!intervals || intervals.every(([start, end]) => start < end && end <= duration)),
  )
  .transform(({ intervals, ...input }): PlaybackCheckpoint =>
    intervals ? { ...input, intervals } : input,
  );
