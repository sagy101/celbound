import { z } from "zod";

// Technical labels only. Never infer style from the poster or the studio.
const style = z.enum([
  "Achromatic",
  "CGI",
  "Chibi",
  "Flash",
  "Full CGI",
  "Mixed Media",
  "Pixel Art",
  "Puppetry",
  "Rotoscoping",
  "Stop Motion",
]);
const limit = 12;
const ids = z.array(z.int().positive()).max(limit);
export const animeTraits = z.strictObject({
  styleTags: z.array(style).max(limit),
  studioIds: ids,
  authorIds: ids,
  compositionIds: ids,
  screenplayIds: ids,
});

const staffEdge = z.object({
  role: z.string().nullable(),
  node: z.object({ id: z.int().positive().nullable().catch(null) }).nullable(),
});
export const staffConnection = z.object({ edges: z.array(staffEdge.nullable()).nullable() });

function distinct<T>(items: T[]) {
  return Array.from(new Set(items)).slice(0, limit);
}

export function releaseTraits(
  safeTags: string[],
  studios: { id?: number | null | undefined }[],
  staff: z.infer<typeof staffConnection> | null | undefined,
) {
  const authors: number[] = [];
  const composition: number[] = [];
  const screenplay: number[] = [];
  // AniList's first page is partial evidence. Ignore unrelated and localized credits.
  for (const edge of staff?.edges ?? []) {
    const id = edge?.node?.id;
    if (!id || !edge.role) continue;
    const role = edge.role.replace(/ \(eps? [0-9, -]+\)$/u, "");
    if (role === "Original Creator" || role === "Original Story") authors.push(id);
    if (role === "Series Composition") composition.push(id);
    if (role === "Script" || role === "Screenplay") screenplay.push(id);
  }
  const traits = {
    styleTags: distinct(safeTags.filter((tag) => style.options.some((s) => s === tag))),
    studioIds: distinct(studios.flatMap(({ id }) => (id ? [id] : []))),
    authorIds: distinct(authors),
    compositionIds: distinct(composition),
    screenplayIds: distinct(screenplay),
  };
  return Object.values(traits).some((values) => values.length)
    ? animeTraits.parse(traits)
    : undefined;
}
