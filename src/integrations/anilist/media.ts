import { z } from "zod";
import { releaseTraits, staffConnection } from "./traits";

const date = z
  .object({
    year: z.int().nullable(),
    month: z.int().min(1).max(12).nullable(),
    day: z.int().min(1).max(31).nullable(),
  })
  .transform((value) => {
    const { year, month, day } = value;
    // Keep partial announcements. An impossible date cannot order a card or identify a release.
    const missing = { year: null, month: null, day: null };
    if (year === null || year <= 0 || year > 9999) return missing;
    if (month === null) return { year, month, day: null };
    if (day !== null && day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return missing;
    return value;
  });
const media = z.object({
  id: z.int().positive(),
  idMal: z.int().positive().nullish().catch(null),
  title: z.object({ english: z.string().nullable(), romaji: z.string() }),
  genres: z.array(z.string()),
  tags: z.array(
    z.object({
      name: z.string(),
      rank: z.number().nullable(),
      isMediaSpoiler: z.boolean().nullable(),
      isGeneralSpoiler: z.boolean().nullish(),
    }),
  ),
  studios: z.object({
    nodes: z.array(z.object({ name: z.string(), id: z.int().positive().nullish().catch(null) })),
  }),
  staff: staffConnection.nullish(),
  source: z.string().nullable(),
  format: z.string().nullable(),
  episodes: z.int().nullable(),
  averageScore: z.number().nullable(),
  popularity: z.number(),
  status: z.string().nullable(),
  startDate: date,
  coverImage: z.object({ extraLarge: z.url({ protocol: /^https$/ }).nullable() }),
  bannerImage: z.url({ protocol: /^https$/ }).nullable(),
  trailer: z.object({ site: z.string().nullable(), id: z.string().nullable() }).nullable(),
  externalLinks: z.array(z.object({ site: z.string(), type: z.string().nullable() })),
  nextAiringEpisode: z
    .object({ episode: z.int().positive(), airingAt: z.int().positive() })
    .nullable(),
  relations: z.object({
    edges: z.array(
      z.object({ relationType: z.string().nullable(), node: z.object({ id: z.int().positive() }) }),
    ),
  }),
  recommendations: z
    .object({
      nodes: z.array(
        z
          .object({
            rating: z.int(),
            mediaRecommendation: z.object({ id: z.int().positive() }).nullable(),
          })
          .nullable(),
      ),
    })
    .optional(),
});
export const mediaSchema = media.transform((m) => {
  const features: Record<string, number> = {};
  for (const g of m.genres) features["Genre: " + g] = 1;
  const labels = new Set<string>();
  for (const t of m.tags) {
    if (t.rank === null || t.rank < 50 || t.isMediaSpoiler) continue;
    features["Tag: " + t.name] = t.rank / 100;
    // Visible labels require explicit spoiler information, even on older catalog rows.
    if (t.rank <= 100 && t.isMediaSpoiler === false && t.isGeneralSpoiler === false)
      labels.add(t.name);
  }
  for (const studio of m.studios.nodes) features["Studio: " + studio.name] = 0.6;
  if (m.source) features["Source: " + m.source] = 0.4;
  if (m.format) features["Format: " + m.format] = 0.25;
  if (m.episodes)
    features["Length: " + (m.episodes <= 13 ? "short" : m.episodes <= 26 ? "medium" : "long")] =
      0.35;
  const safeTags = [...labels];
  const traits = releaseTraits(safeTags, m.studios.nodes, m.staff);
  const id = m.trailer?.id;
  const trailer =
    id && m.trailer?.site === "youtube" && /^[\w-]{11}$/.test(id)
      ? "https://www.youtube.com/watch?v=" + id
      : null;
  return {
    id: m.id,
    idMal: m.idMal ?? null,
    format: m.format,
    title: m.title.english ?? m.title.romaji,
    originalTitle: m.title.romaji,
    genres: m.genres,
    ...(labels.has("Nudity") ? { nudity: true as const } : {}),
    ...(safeTags.length ? { safeTags } : {}),
    ...(traits ? { traits } : {}),
    features,
    quality: m.averageScore ?? 0,
    popularity: m.popularity,
    status: m.status,
    date: m.startDate,
    poster: m.coverImage.extraLarge,
    banner: m.bannerImage,
    trailer,
    services: [
      ...new Set(m.externalLinks.filter((e) => e.type === "STREAMING").map((e) => e.site)),
    ].sort(
      (a, b) => Number(b === "Crunchyroll") - Number(a === "Crunchyroll") || a.localeCompare(b),
    ),
    nextAiring: m.nextAiringEpisode,
    prequels: m.relations.edges.filter((e) => e.relationType === "PREQUEL").map((e) => e.node.id),
    sequelIds: m.relations.edges.filter((e) => e.relationType === "SEQUEL").map((e) => e.node.id),
    recommendations:
      m.recommendations?.nodes.flatMap((n) =>
        n?.mediaRecommendation && n.rating > 0 ? [n.mediaRecommendation.id] : [],
      ) ?? [],
  };
});
export type Anime = z.infer<typeof mediaSchema>;
