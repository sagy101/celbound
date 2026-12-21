import { z } from "zod";
import { learnSearch, siteOrigin } from "./shortcut-input";

export const shortcutSchema = z
  .strictObject({
    id: z.uuid(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(48)
      .regex(/^[^\p{Cc}\p{Cf}]+$/u),
    origin: z.string().refine((origin) => siteOrigin(origin) === origin),
    search: z.string().max(300).optional(),
    mode: z.enum(["title", "episode"]),
    icon: z
      .string()
      .max(24576)
      .regex(/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/)
      .optional(),
  })
  .refine(
    (item) => item.search === undefined || learnSearch(item.origin, item.search) === item.search,
  );
export type Shortcut = z.infer<typeof shortcutSchema>;
export const shortcutsSchema = z
  .array(shortcutSchema)
  .max(12)
  .refine((list) => new Set(list.map((s) => s.id)).size === list.length);
export interface ShortcutTarget {
  aliases?: string[] | undefined;
  singleSeason?: boolean | undefined;
  repeatedName?: boolean | undefined;
  showId?: number | undefined;
  title: string;
  season?: number | undefined;
  episode?: number | undefined;
  name?: string | undefined;
}
export interface Destination {
  label: string;
  href: string;
}
export interface Resolution {
  kind: "changed" | "episode" | "series" | "choices" | "search";
  links: Destination[];
}
export interface Inspection {
  name: string;
  origin: string;
  icon?: string | undefined;
  search?: string | undefined;
  status: "detected" | "manual" | "unavailable" | "assisted";
  canAssist?: boolean | undefined;
}
