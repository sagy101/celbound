import { z } from "zod";
import { emptyPreferences, preferencesSchema, type Preferences } from "./preferences";
import { revisionedPreferences } from "./revisioned-preferences.server";

export const { read: getPreferences, save: setPreferences } = revisionedPreferences<Preferences>(
  "settings.viewing",
  () => ({ ...emptyPreferences, services: [] }),
  preferencesSchema.extend({ revision: z.int().positive() }),
);
