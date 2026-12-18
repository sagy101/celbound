import { z } from "zod";
const id = z.int().positive();
const seasonNumber = z.int().nonnegative();
const airDate = z.union([z.iso.date(), z.literal("").transform(() => null), z.null()]);
const imagePath = z
  .string()
  .regex(/^\/[\w.-]+$/)
  .nullable();
const result = z.object({ id, name: z.string(), first_air_date: airDate, poster_path: imagePath });
export const searchSchema = z.object({ results: z.array(result) });
const nameList = z.array(z.object({ name: z.string() }));
const trailer = z.object({
  site: z.literal("YouTube"),
  type: z.literal("Trailer"),
  official: z.literal(true),
  key: z.string().regex(/^[\w-]{11}$/),
  name: z.string().trim().min(1),
  published_at: z.iso.datetime({ offset: true }),
});
export const showSchema = result.extend({
  original_name: z.string(),
  vote_average: z.number().min(0).max(10).nullish().catch(null),
  vote_count: z.int().nonnegative().nullish().catch(null),
  overview: z.string(),
  status: z.string(),
  backdrop_path: imagePath,
  genres: nameList,
  networks: nameList,
  seasons: z.array(z.object({ season_number: seasonNumber, episode_count: z.int().nonnegative() })),
  // A malformed extra or a non-trailer entry must not discard valid series facts.
  videos: z
    .object({ id: id.optional(), results: z.array(trailer.nullable().catch(null)) })
    .optional()
    .catch(undefined),
});
export const entitySchema = z.object({
  id,
  wikidata_id: z
    .string()
    .regex(/^Q[1-9][0-9]{0,15}$/)
    .nullable(),
});
export const seasonIndexSchema = z.object({
  id,
  seasons: z.array(z.object({ id, season_number: seasonNumber })),
});
export const seasonSchema = z.object({
  season_number: seasonNumber,
  episodes: z.array(
    z.object({
      id,
      season_number: seasonNumber,
      episode_number: z.int().positive(),
      name: z.string(),
      air_date: airDate,
      runtime: z.int().nonnegative().nullable(),
      still_path: imagePath,
    }),
  ),
});
export const countryCode = z.string().regex(/^[A-Z]{2}$/);
export const regionsSchema = z.object({
  results: z.array(z.object({ iso_3166_1: countryCode })),
});
const provider = z.object({
  provider_id: id,
  provider_name: z.string().trim().min(1),
  logo_path: z.string().nullish().catch(null),
});
export type WatchProvider = z.infer<typeof provider>;
const providers = z.array(provider);
export const tvProvidersSchema = z.object({ results: providers });
export const providersSchema = z.object({
  id,
  results: z.record(
    z.string(),
    z.object({
      link: z.url({ protocol: /^https$/ }),
      flatrate: providers.optional(),
      free: providers.optional(),
      ads: providers.optional(),
      buy: providers.optional(),
      rent: providers.optional(),
    }),
  ),
});
export const playbackSeriesSchema = seasonIndexSchema.extend({
  name: z.string().trim().min(1),
  original_name: z.string().trim().min(1),
  first_air_date: airDate,
  external_ids: z.object({
    id: id.optional(),
    imdb_id: z
      .string()
      .regex(/^tt\d{7,10}$/)
      .nullable(),
  }),
});
export const imdbResultsSchema = z.object({
  tv_results: z.array(z.object({ id })),
  movie_results: z.array(z.object({ id })),
  tv_episode_results: z.array(z.object({ id })),
  tv_season_results: z.array(z.object({ id })).optional(),
});
export const playbackSeasonSchema = z.object({
  id,
  season_number: seasonNumber,
  episodes: z.array(
    seasonSchema.shape.episodes.element
      .pick({
        id: true,
        episode_number: true,
        season_number: true,
      })
      .extend({ name: z.string().trim().min(1).max(255).nullish().catch(null) }),
  ),
});
