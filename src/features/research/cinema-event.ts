import { z } from "zod";
import { playbackPreferencesSchema } from "../settings/playback-preferences.ts";

export const cinemaEvent = z
  .strictObject({
    kind: z.literal("cinema"),
    tmdbId: z.int().positive(),
    episodeId: z.int().positive(),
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
    position: z.number().nonnegative(),
    duration: z.number().positive().max(86400),
    mode: z.enum(["ranges", "position"]),
    completion: z.enum(["measured", "estimated"]).nullable(),
    rewatch: z.boolean(),
    tracks: playbackPreferencesSchema.omit({ revision: true }).optional(),
  })
  .refine(
    (p) =>
      p.position <= p.duration &&
      (p.event === "tracks") === !!p.tracks &&
      (p.event !== "checkpoint" || p.completion !== null) &&
      (!p.completion ||
        (p.mode === "ranges"
          ? p.completion === "measured"
          : p.completion === "estimated" && ["pause", "stop", "end"].includes(p.event))),
  );
