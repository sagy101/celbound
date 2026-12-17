import { z } from "zod";
import {
  defaultPlaybackPreferences,
  playbackPreferencesSchema,
  type PlaybackSettings,
} from "./playback-preferences";
import { revisionedPreferences } from "./revisioned-preferences.server";

export const { read: getPlaybackPreferences, save: setPlaybackPreferences } =
  revisionedPreferences<PlaybackSettings>(
    "settings.playback",
    () => ({ ...defaultPlaybackPreferences }),
    playbackPreferencesSchema.extend({ revision: z.int().positive() }),
  );
