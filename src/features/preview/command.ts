import { releaseRating } from "./release";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { seriesDetails } from "./details";
const details = createServerFn({ method: "GET" })
  .validator(z.int().positive())
  .handler(({ data }) => seriesDetails(data));
export const readDetails = (id: number) => details({ data: id });

const searchDetails = createServerFn({ method: "GET" })
  .validator(z.int().positive())
  .handler(({ data }) => seriesDetails(data, "search"));
export const readSearchDetails = (id: number) => searchDetails({ data: id });

const rating = createServerFn({ method: "GET" })
  .validator(
    z.strictObject({
      animeId: z.int().positive(),
      tmdbId: z.int().positive(),
      ratingKey: z.hash("sha256"),
    }),
  )
  .handler(({ data }) => releaseRating(data.animeId, data.tmdbId, data.ratingKey));
export const readRating = (animeId: number, tmdbId: number, ratingKey: string) =>
  rating({ data: { animeId, tmdbId, ratingKey } });
