import { shortcutsSchema, type Shortcut } from "../../lib/shortcut";
import { z } from "zod";

export interface Preferences {
  country: string | null;
  services: number[];
  shortcuts?: Shortcut[] | undefined;
  autoLookup?: boolean | undefined;
  revision: number;
}

export const emptyPreferences: Preferences = { country: null, services: [], revision: 0 };

// Country is the manual override only. The device's detected region stays local.
export const preferencesSchema = z.strictObject({
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
  services: z
    .array(z.int().positive())
    .max(4096)
    .refine((ids) => new Set(ids).size === ids.length),
  shortcuts: shortcutsSchema.optional(),
  autoLookup: z.boolean().optional(),
  revision: z.int().nonnegative(),
});
