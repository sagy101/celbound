import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { shortcutSchema, type ShortcutTarget, type Shortcut } from "../../lib/shortcut";
import { detectSite } from "../../integrations/shortcuts/detect";
import { getDatabase } from "../../db/client";
import { resolveShortcut } from "./resolve.server";

const lookup = createMiddleware().server(({ request, next }) =>
  next({ context: { lookupSignal: request.signal } }),
);

const inspect = createServerFn({ method: "POST" })
  .middleware([lookup])
  .validator(z.strictObject({ origin: shortcutSchema.shape.origin, assist: z.boolean() }))
  .handler(async ({ data, context }) => {
    const result = await detectSite(data.origin, context.lookupSignal, data.assist);
    return { ...result, canAssist: !!result.canAssist && !!process.env.Claude_API_KEY?.trim() };
  });
export function inspectSite(origin: string, assist: boolean, signal: AbortSignal) {
  return inspect({ data: { origin, assist }, signal });
}
const positive = z.int().positive();
const request = z.strictObject({
  id: z.uuid(),
  automatic: z.boolean().optional(),
  expected: z.strictObject({
    origin: shortcutSchema.shape.origin,
    search: shortcutSchema.shape.search,
    mode: shortcutSchema.shape.mode,
  }),
  target: z
    .strictObject({
      title: z.string().trim().min(1).max(500),
      showId: positive.optional(),
      season: positive.optional(),
      episode: positive.optional(),
      name: z.string().max(500).optional(),
    })
    .refine((t) => !!t.season === !!t.episode),
});
const find = createServerFn({ method: "POST" })
  .middleware([lookup])
  .validator(request)
  .handler(({ data, context }) =>
    resolveShortcut(
      data.id,
      data.target,
      data.expected,
      context.lookupSignal,
      getDatabase(),
      data.automatic,
    ),
  );
export function findEpisode(
  id: string,
  target: ShortcutTarget,
  signal: AbortSignal,
  { origin, search, mode }: Pick<Shortcut, "origin" | "search" | "mode">,
  automatic: boolean,
) {
  return find({ data: { id, target, automatic, expected: { origin, search, mode } }, signal });
}
