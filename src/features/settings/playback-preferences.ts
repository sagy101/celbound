import { z } from "zod";
import type { PlaybackPreferences } from "../../lib/cinema";

export type PlaybackSettings = PlaybackPreferences & { revision: number };

export const defaultPlaybackPreferences: PlaybackSettings = {
  audio: "ja",
  subtitles: "en",
  revision: 0,
};

const languages = ["ja", "en", "he"] as const;
export const playbackPreferencesSchema = z.strictObject({
  audio: z.enum(["original", ...languages]),
  subtitles: z.enum(["off", ...languages]),
  revision: z.int().nonnegative(),
});
